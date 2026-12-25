#!/usr/bin/env node
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnvFile, redactText } from "./backup-lib.mjs";

export const DEFAULT_ENV_FILE = process.env.SUPABASE_BACKUP_ENV_FILE || "/Volumes/4T/Frontend Dashboard/.env.local";
const DEFAULT_PG_DUMP = "/opt/homebrew/bin/pg_dump";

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

async function main() {
  const envFile = process.env.SUPABASE_BACKUP_ENV_FILE || DEFAULT_ENV_FILE;
  try {
    const connectionString = await readHiddenLine();
    const valid = validateConnectionString(connectionString);
    await writeConnectionString(envFile, valid);
    const env = await loadEnvFile(envFile);
    const result = await runSchemaOnlyTest({ connectionString: env.SUPABASE_DB_URL, pgDumpBin: process.env.PG_DUMP_BIN || DEFAULT_PG_DUMP });
    if (result.ok) {
      console.log("設定已寫入；public schema 連線測試成功。");
      return;
    }
    console.error(`設定已寫入；public schema 連線測試失敗：${result.reason}`);
    process.exitCode = 1;
  } catch (error) {
    console.error(`設定失敗：${redactText(error.message)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
