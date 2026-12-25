#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { EXCLUDED_TABLE_DATA, loadEnvFile, mergeRuntimeEnv, redactText, resolveSupabaseUrl } from "./backup-lib.mjs";
import { parseOpenApiTables } from "./postgrest-backup.mjs";

const DEFAULT_ENV_FILE = process.env.SUPABASE_BACKUP_ENV_FILE || "/Volumes/4T/Frontend Dashboard/.env.local";
const PAGE_SIZE = 1000;

function parseArgs(argv) {
  const args = { write: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--backup-dir") args.backupDir = argv[++i];
    else if (argv[i] === "--env-file") args.envFile = argv[++i];
    else if (argv[i] === "--supabase-url") args.supabaseUrl = argv[++i];
    else if (argv[i] === "--service-role-key") args.serviceRoleKey = argv[++i];
    else if (argv[i] === "--write") args.write = true;
    else throw new Error(`不認得的參數：${argv[i]}`);
  }
  return args;
}

export function compareTableCounts(expected = {}, actual = {}) {
  const excluded = new Set(EXCLUDED_TABLE_DATA.map((table) => table.replace(/^public\./, "")));
  const tables = [...new Set([...Object.keys(expected), ...Object.keys(actual), ...excluded])].sort();
  return tables.map((table) => {
    const expectedCount = excluded.has(table) ? 0 : expected[table] ?? null;
    const actualCount = excluded.has(table) ? (actual[table] ?? 0) : (actual[table] ?? null);
    return {
      table,
      expected: expectedCount,
      actual: actualCount,
      excluded: excluded.has(table),
      match: actualCount !== null && expectedCount === actualCount,
    };
  });
}

async function readBackupTables(backupDir) {
  const metadata = JSON.parse(await fs.readFile(path.join(backupDir, "metadata", "table-files.json"), "utf8"));
  const tables = [];
  for (const item of metadata.tables || []) {
    const rows = JSON.parse(await fs.readFile(path.join(backupDir, "tables", item.file), "utf8"));
    if (!Array.isArray(rows)) throw new Error(`備份檔不是陣列：${item.name}`);
    tables.push({ ...item, rows });
  }
  return tables;
}

function apiHeaders(apiKey) {
  return { accept: "application/json", apikey: apiKey, authorization: `Bearer ${apiKey}` };
}

async function responseJson(response, label) {
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!response.ok) throw new Error(`${label} 失敗：HTTP ${response.status}`);
  try { return JSON.parse(bytes.toString("utf8")); } catch { throw new Error(`${label} 回傳不是 JSON`); }
}

function parseContentRange(value) {
  const match = String(value || "").match(/\/([0-9]+|\*)$/);
  return match && match[1] !== "*" ? Number(match[1]) : null;
}

async function targetTableCounts({ tables, supabaseUrl, apiKey, fetchImpl }) {
  const baseUrl = supabaseUrl.replace(/\/$/, "");
  const root = await responseJson(await fetchImpl(`${baseUrl}/rest/v1/`, { headers: apiHeaders(apiKey) }), "讀取測試專案 OpenAPI");
  const targetNames = new Set(parseOpenApiTables(root).map((table) => table.name));
  const actual = {};
  for (const table of tables) {
    if (!targetNames.has(table.name)) throw new Error(`測試專案缺少表格：${table.name}`);
    if (table.excluded) { actual[table.name] = 0; continue; }
    const url = new URL(`${baseUrl}/rest/v1/${encodeURIComponent(table.name)}`);
    url.searchParams.set("select", "*");
    url.searchParams.set("limit", "1");
    const response = await fetchImpl(url, { headers: { ...apiHeaders(apiKey), prefer: "count=exact" } });
    await responseJson(response, `驗證表格 ${table.name}`);
    actual[table.name] = parseContentRange(response.headers.get("content-range"));
  }
  return actual;
}

async function writeTables({ tables, supabaseUrl, apiKey, fetchImpl }) {
  const baseUrl = supabaseUrl.replace(/\/$/, "");
  for (const table of tables) {
    if (table.excluded || !table.rows.length) continue;
    for (let offset = 0; offset < table.rows.length; offset += PAGE_SIZE) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/${encodeURIComponent(table.name)}`, {
        method: "POST",
        headers: { ...apiHeaders(apiKey), "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(table.rows.slice(offset, offset + PAGE_SIZE)),
      });
      if (!response.ok) throw new Error(`寫入表格 ${table.name} 失敗：HTTP ${response.status}`);
      await response.arrayBuffer();
    }
  }
}

export async function restoreLocal({ backupDir, envFile = DEFAULT_ENV_FILE, supabaseUrl, serviceRoleKey, write = false, fetchImpl = fetch } = {}) {
  if (!backupDir) throw new Error("需要 --backup-dir");
  const tables = await readBackupTables(backupDir);
  const expected = Object.fromEntries(tables.map((table) => [table.name, table.excluded ? 0 : table.rows.length]));
  let target = null;
  if (supabaseUrl || serviceRoleKey || write) {
    const env = mergeRuntimeEnv(await loadEnvFile(envFile));
    target = { supabaseUrl: supabaseUrl || resolveSupabaseUrl(env), apiKey: serviceRoleKey || env.SUPABASE_SERVICE_ROLE_KEY };
    if (!target.supabaseUrl || !target.apiKey) throw new Error("指定測試專案時需要 URL 與 service role key");
    if (write) await writeTables({ tables, ...target, fetchImpl });
  }
  const actual = target ? await targetTableCounts({ tables, ...target, fetchImpl }) : expected;
  const comparison = compareTableCounts(expected, actual);
  const result = {
    mode: target ? (write ? "write_and_verify" : "verify_only") : "local_file_verify_only",
    started_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    target_project: Boolean(target),
    comparison,
    all_match: comparison.every((item) => item.match),
  };
  await fs.writeFile(path.join(backupDir, "restore-postgrest-result.json"), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  return result;
}

async function main() {
  try {
    const result = await restoreLocal(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    if (!result.all_match) process.exitCode = 1;
  } catch (error) {
    console.error(`PostgREST 還原演練失敗：${redactText(error.message)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
