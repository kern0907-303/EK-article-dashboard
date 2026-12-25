#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { EXCLUDED_TABLE_DATA, psqlArgs, redactText } from "./backup-lib.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--backup-dir") args.backupDir = argv[++i];
    else if (argv[i] === "--local-db-url") args.localDbUrl = argv[++i];
    else if (argv[i] === "--psql-bin") args.psqlBin = argv[++i];
    else if (argv[i] === "--pg-restore-bin") args.pgRestoreBin = argv[++i];
    else throw new Error(`不認得的參數：${argv[i]}`);
  }
  return args;
}

function runText(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else reject(new Error(`${command} 退出碼 ${code}：${redactText(Buffer.concat(stderr).toString("utf8"))}`));
    });
  });
}

async function tableCounts(dbUrl, psqlBin) {
  const tableText = await runText(psqlBin, psqlArgs(dbUrl, "select tablename from pg_tables where schemaname = 'public' order by tablename;"));
  const tables = tableText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const result = {};
  for (const table of tables) {
    const identifier = table.replaceAll('"', '""');
    const count = await runText(psqlBin, psqlArgs(dbUrl, `select count(*) from public."${identifier}";`));
    result[table] = Number(count.trim());
  }
  return result;
}

export function compareTableCounts(expected = {}, actual = {}) {
  const excluded = new Set(EXCLUDED_TABLE_DATA.map((table) => table.replace(/^public\./, "")));
  const tables = [...new Set([...Object.keys(expected), ...Object.keys(actual), ...excluded])].sort();
  return tables.map((table) => {
    if (excluded.has(table)) {
      const actualCount = actual[table] ?? 0;
      return { table, expected: 0, actual: actualCount, excluded: true, match: actualCount === 0 };
    }
    return { table, expected: expected[table] ?? null, actual: actual[table] ?? null, excluded: false, match: expected[table] === actual[table] };
  });
}

export async function restoreLocal({ backupDir, localDbUrl, psqlBin = "/opt/homebrew/bin/psql", pgRestoreBin = "/opt/homebrew/bin/pg_restore" }) {
  if (!backupDir || !localDbUrl) throw new Error("需要 --backup-dir 與 --local-db-url");
  if (!/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(localDbUrl)) throw new Error("安全檢查：還原演練只允許 localhost Postgres，不接受雲端連線");
  const dumpPath = path.join(backupDir, "public.dump");
  const expectedPath = path.join(backupDir, "metadata", "public-table-counts.json");
  const expected = JSON.parse(await fs.readFile(expectedPath, "utf8"));
  const started = Date.now();
  await runText(pgRestoreBin, ["--dbname", localDbUrl, "--no-owner", "--no-acl", "--clean", "--if-exists", dumpPath]);
  const actual = await tableCounts(localDbUrl, psqlBin);
  const comparison = compareTableCounts(expected, actual);
  const result = { started_at: new Date(started).toISOString(), finished_at: new Date().toISOString(), duration_ms: Date.now() - started, all_match: comparison.every((item) => item.match), comparison };
  await fs.writeFile(path.join(backupDir, "restore-local-result.json"), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  return result;
}

async function main() {
  try {
    const result = await restoreLocal(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    if (!result.all_match) process.exitCode = 1;
  } catch (error) {
    console.error(`本機還原演練失敗：${redactText(error.message)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
