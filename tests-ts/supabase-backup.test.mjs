import test from "node:test";
import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildUsageMeterUrl,
  diffStorageObjects,
  EXCLUDED_TABLE_DATA,
  md5FilePath,
  monthlyTrafficEstimate,
  parseEnvFile,
  redactText,
  retentionCandidates,
  thresholdCrossings,
} from "../ops/supabase-backup/backup-lib.mjs";
import { hasSuccessfulBackup, latestSuccessfulBackupDate, listStorageObjects, recentBackupDecision, runBackup, syncImages } from "../ops/supabase-backup/backup.mjs";
import { exportPublicTables, parseOpenApiTables, tableFileName } from "../ops/supabase-backup/postgrest-backup.mjs";
import { checkUsage } from "../ops/supabase-backup/usage-check.mjs";
import { billingCycleStartDay, currentMonthWindow } from "../ops/supabase-backup/usage-check.mjs";
import { compareTableCounts, restoreLocal } from "../ops/supabase-backup/restore-local.mjs";
import { readLatestDatabaseTransferBytes } from "../ops/supabase-backup/traffic-estimate.mjs";
import { runLaunchdBackup } from "../ops/supabase-backup/launchd-entry.mjs";

const execFile = promisify(execFileCallback);

function tableDefinition(properties) {
  return { type: "object", properties };
}

const fixtureOpenApi = {
  paths: {
    "/sample": { get: {} },
    "/no_pk": { get: {} },
    "/knowledge_notes": { get: {} },
  },
  definitions: {
    sample: tableDefinition({ id: { description: "Note: This is a Primary Key.<pk/>", type: "integer" }, value: { type: "string" } }),
    no_pk: tableDefinition({ first: { type: "string" }, second: { type: "string" } }),
    knowledge_notes: tableDefinition({ id: { description: "Note: This is a Primary Key.<pk/>", type: "integer" }, content: { type: "string" } }),
  },
};

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

async function startApiServer() {
  const rows = [{ id: 1, value: "one" }];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/rest/v1/") {
      response.writeHead(200, { "content-type": "application/openapi+json" });
      response.end(JSON.stringify(fixtureOpenApi));
      return;
    }
    if (url.pathname === "/rest/v1/sample") {
      response.writeHead(200, { "content-type": "application/json", "content-range": "0-0/1" });
      response.end(JSON.stringify(rows));
      return;
    }
    if (url.pathname === "/rest/v1/no_pk") {
      response.writeHead(200, { "content-type": "application/json", "content-range": "0-0/0" });
      response.end("[]");
      return;
    }
    if (url.pathname === "/rest/v1/knowledge_notes") {
      response.writeHead(200, { "content-type": "application/json", "content-range": "0-0/0" });
      response.end("[]");
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return { server, url: `http://127.0.0.1:${address.port}` };
}

test("env parser 支援引號且不會在輸出中帶 secret", () => {
  const env = parseEnvFile('NEXT_PUBLIC_SUPABASE_URL="https://example.supabase.co"\nSUPABASE_SERVICE_ROLE_KEY=synthetic-key\nFOO=bar');
  assert.equal(env.FOO, "bar");
  assert.match(env.NEXT_PUBLIC_SUPABASE_URL, /^https:/);
  assert.match(redactText("Bearer eyJsynthetic-token-value-that-is-long-enough"), /\[redacted\]/);
});

test("OpenAPI 表格清單與主鍵排序欄位來自根路徑，不寫死表名", () => {
  const tables = parseOpenApiTables(fixtureOpenApi);
  assert.deepEqual(tables.map((table) => table.name), ["knowledge_notes", "no_pk", "sample"]);
  assert.deepEqual(tables.find((table) => table.name === "sample").orderColumns, ["id"]);
  assert.deepEqual(tables.find((table) => table.name === "no_pk").orderColumns, ["first", "second"]);
  assert.equal(tables.find((table) => table.name === "no_pk").orderFallback, "all_columns_no_primary_key");
  assert.equal(tableFileName("Erick Firm 表格").endsWith(".json"), true);
});

test("PostgREST 匯出每表 JSON、每頁最多 1000 列、排除兩張 MDbook 表", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-postgrest-export-"));
  const requests = [];
  const bigRows = Array.from({ length: 1001 }, (_, id) => ({ id, value: `v${id}` }));
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input));
    requests.push({ path: url.pathname, query: url.search, method: options.method || "GET" });
    if (url.pathname.endsWith("/rest/v1/")) return jsonResponse(fixtureOpenApi);
    if (url.pathname.endsWith("/sample")) {
      const offset = Number(url.searchParams.get("offset"));
      return jsonResponse(bigRows.slice(offset, offset + Number(url.searchParams.get("limit"))));
    }
    if (url.pathname.endsWith("/no_pk")) return jsonResponse([]);
    throw new Error(`不應讀取：${url.pathname}`);
  };
  const result = await exportPublicTables({ supabaseUrl: "https://example.supabase.co", apiKey: "synthetic-key", outputDir: temp, fetchImpl });
  assert.equal(result.counts.sample, 1001);
  assert.equal(result.counts.knowledge_notes, 0);
  assert.equal(requests.filter((item) => item.path.endsWith("/sample")).length, 2);
  assert.match(requests.find((item) => item.path.endsWith("/sample")).query, /order=id\.asc/);
  assert.equal(requests.some((item) => item.path.endsWith("/knowledge_notes")), false);
  const sample = JSON.parse(await fs.readFile(path.join(temp, tableFileName("sample")), "utf8"));
  assert.equal(sample.length, 1001);
  assert.equal(JSON.parse(await fs.readFile(path.join(temp, tableFileName("knowledge_notes")), "utf8")).length, 0);
  assert.ok(result.responseBytes > 0);
});

test("流量估算每月 10 次，直接使用收到的回應量", () => {
  const estimate = monthlyTrafficEstimate({ databaseRawBytes: 10_000_000, compressionRatio: 0.4, imageBytesThisCycle: 0, usageResponseBytes: 50_000, usageCallsPerDay: 2 });
  assert.equal(estimate.A_database_per_run, 10_000_000);
  assert.equal(estimate.A_database_monthly, 100_000_000);
  assert.equal(estimate.withinCap, true);
});

test("圖片差異只回傳本機沒有的新增檔案，不重抓既有檔案", () => {
  const pending = diffStorageObjects([
    { bucket_id: "social-images", name: "old.jpg", metadata: { size: 10 }, etag: "a" },
    { bucket_id: "social-images", name: "new.jpg", metadata: { size: 20 }, etag: "b" },
    { bucket_id: "social-images", name: "changed.jpg", metadata: { size: 30 }, etag: "c" },
  ], {
    "social-images/old.jpg": { size: 10, etag: "a" },
    "social-images/changed.jpg": { size: 30, etag: "old" },
  });
  assert.deepEqual(pending.map((item) => item.name), ["new.jpg"]);
});

test("Storage 清單走 Storage API，不走資料庫連線", async () => {
  const rows = await listStorageObjects({
    supabaseUrl: "https://example.supabase.co",
    apiKey: "synthetic-key",
    fetchImpl: async (input, options) => {
      assert.equal(options.method, "POST");
      assert.match(String(input), /\/storage\/v1\/object\/list\/social-images$/);
      return jsonResponse([{ name: "one.jpg", metadata: { size: 7 }, etag: "e" }]);
    },
  });
  assert.deepEqual(rows.objects, [{ bucket_id: "social-images", name: "one.jpg", size: 7, etag: "e" }]);
  assert.ok(rows.responseBytes > 0);
});

test("PostgREST 備份流程輸出 manifest、實際回應量並在三天內跳過", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-postgrest-"));
  const envFile = path.join(temp, ".env.local");
  await fs.writeFile(envFile, "NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co\nSUPABASE_SERVICE_ROLE_KEY=synthetic-key\n");
  const rows = Array.from({ length: 1001 }, (_, id) => ({ id, value: `v${id}` }));
  const calls = [];
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname.endsWith("/rest/v1/")) return jsonResponse(fixtureOpenApi);
    if (url.pathname.endsWith("/sample")) {
      const offset = Number(url.searchParams.get("offset"));
      return jsonResponse(rows.slice(offset, offset + Number(url.searchParams.get("limit"))));
    }
    if (url.pathname.endsWith("/no_pk")) return jsonResponse([]);
    throw new Error(`不應讀取：${url.pathname}`);
  };
  const root = path.join(temp, "backups");
  const result = await runBackup({ envFile, backupRoot: root, noTelegram: true, now: new Date("2026-12-25T04:00:00+08:00"), fetchImpl });
  assert.equal(result.status, "success");
  assert.equal(result.public_table_counts.sample, 1001);
  assert.equal(result.database_transfer_bytes, result.actual_transfer_bytes);
  assert.equal(result.archive_md5.length, 32);
  assert.ok(result.archive_bytes > 0);
  assert.equal((await fs.stat(path.join(root, "2026-12-25", result.archive))).size, result.archive_bytes);
  assert.equal(await hasSuccessfulBackup(root, "2026-12-25"), true);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, "2026-12-25", "manifest.json"), "utf8")).excluded_tables.includes("knowledge_notes"), true);
  const callCount = calls.length;
  const rerun = await runBackup({ envFile, backupRoot: root, noTelegram: true, now: new Date("2026-12-26T04:00:00+08:00"), fetchImpl: async () => { throw new Error("skip path must not fetch"); } });
  assert.equal(rerun.skipped, true);
  assert.equal(calls.length, callCount);
});

test("成功備份間隔未滿 3 天跳過，滿 3 天執行，沒有紀錄也執行", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-interval-"));
  const previous = path.join(temp, "2026-12-25");
  await fs.mkdir(previous, { recursive: true });
  await fs.writeFile(path.join(previous, "manifest.json"), JSON.stringify({ status: "success" }));
  assert.equal(await latestSuccessfulBackupDate(temp), "2026-12-25");
  assert.deepEqual(await recentBackupDecision(temp, "2026-12-26"), { skip: true, lastDate: "2026-12-25", elapsedDays: 1 });
  assert.deepEqual(await recentBackupDecision(temp, "2026-12-27"), { skip: true, lastDate: "2026-12-25", elapsedDays: 2 });
  assert.deepEqual(await recentBackupDecision(temp, "2026-12-28"), { skip: false, lastDate: "2026-12-25", elapsedDays: 3 });
  assert.deepEqual(await recentBackupDecision(path.join(temp, "missing"), "2026-12-28"), { skip: false, lastDate: null, elapsedDays: null });
});

test("用量提醒依每月 25 日起算且去重鍵使用週期", async () => {
  assert.equal(billingCycleStartDay({}), 25);
  assert.equal(currentMonthWindow(new Date("2026-12-24T12:00:00Z"), 25).cycleKey, "2026-11-25");
  assert.equal(currentMonthWindow(new Date("2026-12-25T00:00:00Z"), 25).cycleKey, "2026-12-25");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-usage-"));
  const fetchImpl = async () => ({ ok: true, json: async () => ({ data: { attributes: { summary: { quantity: 4_000_000_000 } } } }) });
  const notifications = [];
  const env = { SUPABASE_ORG_SLUG: "erick", SUPABASE_MANAGEMENT_API_TOKEN: "synthetic-token", SUPABASE_EGRESS_QUOTA_GB: "5", SUPABASE_LOGS_INGEST_QUOTA_GB: "5" };
  await checkUsage({ env, fetchImpl, backupRoot: temp, now: new Date("2026-12-24T12:00:00Z"), notify: async (_env, text) => { notifications.push(text); return { sent: true }; } });
  const state = JSON.parse(await fs.readFile(path.join(temp, "usage-alert-state.json"), "utf8"));
  assert.ok(Object.keys(state).every((key) => key.startsWith("2026-11-25:")));
  assert.ok(notifications.length > 0);
});

test("沒有 PAT 時用量提醒顯示未啟用並正常結束，不發通知", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-usage-"));
  const result = await checkUsage({ env: {}, backupRoot: temp });
  assert.equal(result.status, "disabled");
  assert.equal(result.message, "用量提醒未啟用");
  assert.match(result.reason, /不發 Telegram/);
  assert.deepEqual(thresholdCrossings(4.6, 5), [70, 90]);
});

test("MD5 以檔案內容計算", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-md5-"));
  const file = path.join(temp, "sample");
  await fs.writeFile(file, "abc");
  assert.equal(await md5FilePath(file), "900150983cd24fb0d6963f7d28e17f72");
});

test("traffic-estimate 優先讀最近一次成功 manifest 的實際大小", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-estimate-"));
  await fs.mkdir(path.join(temp, "2026-12-24"), { recursive: true });
  await fs.writeFile(path.join(temp, "2026-12-24", "manifest.json"), JSON.stringify({ status: "success", database_transfer_bytes: 123456 }));
  await fs.mkdir(path.join(temp, "2026-12-25"), { recursive: true });
  await fs.writeFile(path.join(temp, "2026-12-25", "manifest.json"), JSON.stringify({ status: "failed", database_transfer_bytes: 999999 }));
  assert.deepEqual(await readLatestDatabaseTransferBytes(temp), { bytes: 123456, date: "2026-12-24" });
  assert.equal(await readLatestDatabaseTransferBytes(path.join(temp, "missing")), null);
});

test("PostgREST 還原預設只驗證 JSON，不發任何寫入請求", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-restore-"));
  await fs.mkdir(path.join(temp, "metadata"), { recursive: true });
  await fs.mkdir(path.join(temp, "tables"), { recursive: true });
  const file = tableFileName("sample");
  await fs.writeFile(path.join(temp, "tables", file), "[{\"id\":1}]\n");
  await fs.writeFile(path.join(temp, "metadata", "table-files.json"), JSON.stringify({ tables: [{ name: "sample", file, rows: 1, excluded: false }] }));
  const result = await restoreLocal({ backupDir: temp });
  assert.equal(result.mode, "local_file_verify_only");
  assert.equal(result.all_match, true);
  const writes = [];
  const remote = await restoreLocal({ backupDir: temp, supabaseUrl: "https://test.supabase.co", serviceRoleKey: "synthetic-key", fetchImpl: async (input, options = {}) => {
    writes.push(options.method || "GET");
    const url = String(input);
    if (url.endsWith("/rest/v1/")) return jsonResponse({ paths: { "/sample": { get: {} } }, definitions: { sample: tableDefinition({ id: { description: "<pk/>", type: "integer" } }) } });
    return new Response("[]", { status: 200, headers: { "content-type": "application/json", "content-range": "0-0/1" } });
  } });
  assert.equal(remote.mode, "verify_only");
  assert.deepEqual(writes, ["GET", "GET"]);
  assert.deepEqual(compareTableCounts({ sample: 1, knowledge_notes: 99 }, { sample: 1, knowledge_notes: 0 }).find((row) => row.table === "knowledge_notes"), { table: "knowledge_notes", expected: 0, actual: 0, excluded: true, match: true });
});

test("run.sh 透過 PostgREST 真實執行，兩次皆清除 lock", async () => {
  const api = await startApiServer();
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-run-sh-"));
  const envFile = path.join(temp, ".env.local");
  await fs.writeFile(envFile, `NEXT_PUBLIC_SUPABASE_URL=${api.url}\nSUPABASE_SERVICE_ROLE_KEY=synthetic-key\n`);
  const backupRoot = path.join(temp, "backups");
  const runScript = path.resolve("ops/supabase-backup/run.sh");
  try {
    const runEnv = { ...process.env, SUPABASE_BACKUP_ROOT: backupRoot, SUPABASE_BACKUP_ENV_FILE: envFile, SUPABASE_BACKUP_MOUNT_WAIT_SECONDS: "1" };
    const first = await execFile("/bin/zsh", [runScript, "--no-telegram"], { env: runEnv, maxBuffer: 1_000_000 });
    assert.match(first.stdout, /archive_md5/);
    await assert.rejects(() => fs.access(path.join(backupRoot, ".lock")));
    const second = await execFile("/bin/zsh", [runScript, "--no-telegram"], { env: runEnv, maxBuffer: 1_000_000 });
    assert.match(second.stdout, /"skipped": true/);
    await assert.rejects(() => fs.access(path.join(backupRoot, ".lock")));
  } finally {
    await new Promise((resolve) => api.server.close(resolve));
  }
});

test("launchd Node 入口保留 lock 並在結束時清除", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-launchd-"));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
  await fs.mkdir(path.join(temp, today), { recursive: true });
  await fs.writeFile(path.join(temp, today, "manifest.json"), JSON.stringify({ status: "success" }));
  const result = await runLaunchdBackup({ backupRoot: temp, envFile: path.join(temp, "missing.env") });
  assert.equal(result.skipped, true);
  await assert.rejects(() => fs.access(path.join(temp, ".lock")));
});

test("第一次圖片只建立 skipped_existing manifest，不下載既有圖片", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-images-"));
  let downloads = 0;
  const result = await syncImages({
    supabaseUrl: "https://example.supabase.co",
    apiKey: "synthetic-key",
    backupRoot: temp,
    listObjects: async () => [{ bucket_id: "social-images", name: "first.jpg", metadata: { size: 700_000_000 }, etag: "a" }],
    fetchImpl: async () => { downloads += 1; return jsonResponse([]); },
  });
  assert.equal(result.status, "initialized");
  assert.equal(result.skipped_existing, 1);
  assert.equal(downloads, 0);
  const manifest = JSON.parse(await fs.readFile(path.join(temp, "storage", ".manifest.json"), "utf8"));
  assert.equal(manifest.objects["social-images/first.jpg"].status, "skipped_existing");
});

test("之後只下載新圖片，下載量以回應位元組計算並先檢查流量", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-images-"));
  const list = [{ bucket_id: "social-images", name: "old.jpg", metadata: { size: 3 }, etag: "a" }, { bucket_id: "social-images", name: "new.jpg", metadata: { size: 3 }, etag: "b" }];
  await fs.mkdir(path.join(temp, "storage"), { recursive: true });
  await fs.writeFile(path.join(temp, "storage", ".manifest.json"), JSON.stringify({ objects: { "social-images/old.jpg": { ...list[0], status: "skipped_existing" } } }));
  let downloads = 0;
  const next = await syncImages({ supabaseUrl: "https://example.supabase.co", apiKey: "synthetic-key", backupRoot: temp, databaseBytesThisCycle: 10, listObjects: async () => list, fetchImpl: async () => { downloads += 1; return new Response("new", { status: 200 }); } });
  assert.equal(next.status, "synced");
  assert.equal(downloads, 1);
  assert.equal(next.downloadedBytes, 3);
  const tooLargeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-images-"));
  await fs.mkdir(path.join(tooLargeRoot, "storage"), { recursive: true });
  await fs.writeFile(path.join(tooLargeRoot, "storage", ".manifest.json"), JSON.stringify({ objects: { "social-images/old.jpg": list[0] } }));
  await assert.rejects(() => syncImages({ supabaseUrl: "https://example.supabase.co", apiKey: "synthetic-key", backupRoot: tooLargeRoot, databaseBytesThisCycle: 360_000_000, listObjects: async () => [{ ...list[0] }, { bucket_id: "social-images", name: "too-large.jpg", metadata: { size: 200_000_000 }, etag: "c" }], fetchImpl: async () => ({ ok: true, body: ReadableStream.from([Buffer.from("must not download")]) }) }), /超過本月 0.5 GB/);
});

test("30 天保留規則只把超過期限的資料夾移到待刪區", () => {
  assert.deepEqual(retentionCandidates(["2026-11-20", "2026-11-24", "2026-11-25", "2026-12-01", "notes"], new Date("2026-12-25T00:00:00+08:00"), 30), ["2026-11-20", "2026-11-24"]);
});

test("Management API 用量端點使用官方 v2 路徑", () => {
  const url = buildUsageMeterUrl({ orgSlug: "erick", meter: "egress", startAt: "2026-12-01T00:00:00Z", endAt: "2026-12-26T00:00:00Z" });
  assert.match(url, /^https:\/\/api\.supabase\.com\/v2\/organizations\/erick\/usage\/meters\/egress\?/);
  assert.match(url, /start_at=/);
});

test("EXCLUDED_TABLE_DATA 只保留兩張 MDbook 資料表", () => {
  assert.deepEqual(EXCLUDED_TABLE_DATA, ["public.knowledge_notes", "public.knowledge_import_batches"]);
});
