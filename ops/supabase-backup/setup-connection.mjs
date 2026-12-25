#!/usr/bin/env node
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnvFile, psqlArgs, redactText } from "./backup-lib.mjs";

export const DEFAULT_ENV_FILE = process.env.SUPABASE_BACKUP_ENV_FILE || "/Volumes/4T/Frontend Dashboard/.env.local";
const DEFAULT_PG_DUMP = "/opt/homebrew/bin/pg_dump";
const DEFAULT_PSQL = "/opt/homebrew/bin/psql";

export function hasPasswordPlaceholder(value) {
  return String(value ?? "").includes("[YOUR-PASSWORD]");
}

export function fillPasswordPlaceholder(connectionString, password) {
  const input = String(connectionString ?? "");
  if (!hasPasswordPlaceholder(input)) return validateConnectionString(input);
  if (!String(password ?? "")) throw new Error("資料庫密碼不可為空");
  return validateConnectionString(input.replaceAll("[YOUR-PASSWORD]", encodeURIComponent(String(password))));
}

export function validateConnectionString(value) {
  const connectionString = String(value ?? "").trim();
  if (!connectionString.startsWith("postgresql://")) {
    throw new Error("連線字串必須以 postgresql:// 開頭");
  }
  if (/\s/.test(connectionString)) throw new Error("連線字串不可包含空白");
  return connectionString;
}

export function buildSchemaOnlyArgs(connectionString, outputFile = "/dev/null") {
  return [
    "--dbname", connectionString,
    "--schema-only",
    "--schema=public",
    "--no-owner",
    "--no-acl",
    "--file", outputFile,
  ];
}

export function parsePostgresMajor(versionText) {
  const match = String(versionText ?? "").match(/PostgreSQL(?:\)\s*)?\s+([0-9]+)(?:\.([0-9]+))?/i);
  return match ? Number(match[1]) : null;
}

export function comparePostgresVersions(pgDumpVersion, serverVersion) {
  const clientMajor = parsePostgresMajor(pgDumpVersion);
  const serverMajor = parsePostgresMajor(serverVersion);
  if (clientMajor === null || serverMajor === null) {
    return { compatible: false, message: "無法解析 pg_dump 或伺服器版本，未判定為相容。" };
  }
  if (clientMajor < serverMajor) {
    return { compatible: false, message: `版本不相容：pg_dump ${clientMajor} 不能安全備份 PostgreSQL ${serverMajor}，請使用同版或更新的 pg_dump。` };
  }
  if (clientMajor > serverMajor) {
    return { compatible: true, message: `pg_dump ${clientMajor} 高於伺服器 PostgreSQL ${serverMajor}，依 PostgreSQL 向前相容規則繼續。` };
  }
  return { compatible: true, message: `pg_dump 與伺服器同為 PostgreSQL ${serverMajor} major version。` };
}

export function updateEnvText(existingText, connectionString) {
  const lines = String(existingText ?? "").split(/\r?\n/);
  let replaced = false;
  const updated = lines.map((line) => {
    if (/^(?:export\s+)?SUPABASE_DB_URL\s*=/.test(line)) {
      replaced = true;
      return `SUPABASE_DB_URL=${connectionString}`;
    }
    return line;
  });
  if (!replaced) {
    while (updated.length && updated.at(-1) === "") updated.pop();
    updated.push(`SUPABASE_DB_URL=${connectionString}`);
  }
  return `${updated.join("\n").replace(/\n+$/, "")}\n`;
}

export async function writeConnectionString(envFile, connectionString) {
  const valid = validateConnectionString(connectionString);
  let existing = "";
  try {
    existing = await fs.readFile(envFile, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await fs.mkdir(path.dirname(envFile), { recursive: true, mode: 0o700 });
  await fs.writeFile(envFile, updateEnvText(existing, valid), { mode: 0o600 });
  await fs.chmod(envFile, 0o600);
  return envFile;
}

export function readHiddenLine({ input = process.stdin, output = process.stdout, prompt = "請貼上 Postgres 連線字串：" } = {}) {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return new Promise((resolve, reject) => {
      output.write(prompt);
      let value = "";
      input.setEncoding("utf8");
      const onData = (chunk) => {
        value += chunk;
        if (/[\r\n]/.test(value)) {
          input.removeListener("data", onData);
          resolve(value.split(/\r?\n/, 1)[0]);
        }
      };
      input.on("data", onData);
      input.once("error", reject);
    });
  }
  return new Promise((resolve, reject) => {
    output.write(prompt);
    let value = "";
    const finish = () => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      output.write("\n");
      resolve(value);
    };
    const onData = (chunk) => {
      for (const byte of Buffer.from(chunk)) {
        if (byte === 3) {
          input.setRawMode(false);
          input.pause();
          input.removeListener("data", onData);
          reject(new Error("使用者取消設定"));
          return;
        }
        if (byte === 13 || byte === 10) return finish();
        if (byte === 127 || byte === 8) value = value.slice(0, -1);
        else if (byte >= 32) value += String.fromCharCode(byte);
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

export function runSchemaOnlyTest({ connectionString, pgDumpBin = DEFAULT_PG_DUMP, spawnImpl = spawn } = {}) {
  const valid = validateConnectionString(connectionString);
  return new Promise((resolve) => {
    const child = spawnImpl(pgDumpBin, buildSchemaOnlyArgs(valid), { stdio: ["ignore", "ignore", "pipe"] });
    const errors = [];
    child.stderr?.on("data", (chunk) => errors.push(Buffer.from(chunk)));
    child.on("error", (error) => resolve({ ok: false, reason: redactText(error.message) }));
    child.on("close", (code, signal) => {
      if (code === 0) return resolve({ ok: true });
      resolve({ ok: false, reason: redactText(signal ? `pg_dump 以 ${signal} 結束` : `pg_dump 退出碼 ${code}：${Buffer.concat(errors).toString("utf8")}`) });
    });
  });
}

function runCaptured(command, args, spawnImpl = spawn) {
  return new Promise((resolve) => {
    const child = spawnImpl(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout?.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.stderr?.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    child.on("error", (error) => resolve({ ok: false, reason: redactText(error.message) }));
    child.on("close", (code, signal) => {
      if (code === 0) return resolve({ ok: true, stdout: Buffer.concat(stdout).toString("utf8").trim() });
      resolve({ ok: false, reason: redactText(signal ? `${command} 以 ${signal} 結束` : `${command} 退出碼 ${code}：${Buffer.concat(stderr).toString("utf8")}`) });
    });
  });
}

export async function getVersions({ connectionString, pgDumpBin = DEFAULT_PG_DUMP, psqlBin = DEFAULT_PSQL, spawnImpl = spawn } = {}) {
  const client = await runCaptured(pgDumpBin, ["--version"], spawnImpl);
  if (!client.ok) return { ok: false, reason: `取得 pg_dump 版本失敗：${client.reason}` };
  const server = await runCaptured(psqlBin, [...psqlArgs(validateConnectionString(connectionString), "select version();")], spawnImpl);
  if (!server.ok) return { ok: false, reason: `取得 PostgreSQL 伺服器版本失敗：${server.reason}` };
  const compatibility = comparePostgresVersions(client.stdout, server.stdout);
  return { ok: compatibility.compatible, pgDumpVersion: client.stdout, serverVersion: server.stdout, ...compatibility };
}

async function main() {
  const envFile = process.env.SUPABASE_BACKUP_ENV_FILE || DEFAULT_ENV_FILE;
  try {
    const input = await readHiddenLine();
    const password = hasPasswordPlaceholder(input)
      ? await readHiddenLine({ prompt: "請貼上資料庫密碼：" })
      : undefined;
    const valid = fillPasswordPlaceholder(input, password);
    await writeConnectionString(envFile, valid);
    const env = await loadEnvFile(envFile);
    const result = await runSchemaOnlyTest({ connectionString: env.SUPABASE_DB_URL, pgDumpBin: process.env.PG_DUMP_BIN || DEFAULT_PG_DUMP });
    if (!result.ok) {
      console.error(`設定已寫入；public schema 連線測試失敗：${result.reason}`);
      process.exitCode = 1;
      return;
    }
    const versions = await getVersions({ connectionString: env.SUPABASE_DB_URL, pgDumpBin: process.env.PG_DUMP_BIN || DEFAULT_PG_DUMP, psqlBin: process.env.PSQL_BIN || DEFAULT_PSQL });
    if (!versions.ok) {
      if (versions.pgDumpVersion && versions.serverVersion) {
        console.error(`設定已寫入；public schema 連線成功。pg_dump：${versions.pgDumpVersion}；伺服器：${versions.serverVersion}。${versions.message}`);
      } else {
        console.error(`設定已寫入；public schema 連線成功，但${versions.reason}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log(`設定已寫入；public schema 連線測試成功。pg_dump：${versions.pgDumpVersion}；伺服器：${versions.serverVersion}。${versions.message}`);
  } catch (error) {
    console.error(`設定失敗：${redactText(error.message)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
