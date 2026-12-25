import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildUsageMeterUrl,
  diffStorageObjects,
  md5FilePath,
  monthlyTrafficEstimate,
  parseEnvFile,
  pgDumpArgs,
  redactText,
  retentionCandidates,
  thresholdCrossings,
} from "../ops/supabase-backup/backup-lib.mjs";
import { hasSuccessfulBackup, runBackup, syncImages } from "../ops/supabase-backup/backup.mjs";
import { checkUsage } from "../ops/supabase-backup/usage-check.mjs";
import {
  buildSchemaOnlyArgs,
  comparePostgresVersions,
  fillPasswordPlaceholder,
  getVersions,
  hasPasswordPlaceholder,
  parsePostgresMajor,
  runSchemaOnlyTest,
  updateEnvText,
  validateConnectionString,
  writeConnectionString,
} from "../ops/supabase-backup/setup-connection.mjs";
import { restoreLocal } from "../ops/supabase-backup/restore-local.mjs";

test("env parser 支援引號且不會在輸出中帶 secret", () => {
  const env = parseEnvFile('SUPABASE_DB_URL="postgresql://u:secret@localhost/db"\n# ignored\nFOO=bar');
  assert.equal(env.FOO, "bar");
  assert.match(env.SUPABASE_DB_URL, /^postgresql:/);
  assert.match(redactText(env.SUPABASE_DB_URL), /\[redacted\]/);
});

test("pg_dump 使用未壓縮 custom 格式並排除兩張資料表的資料", () => {
  const args = pgDumpArgs("postgresql://user:secret@localhost/db", "/tmp/public.dump");
  assert.ok(args.includes("--schema=public"));
  assert.ok(args.includes("--format=custom"));
  assert.ok(args.includes("--compress=0"));
  assert.ok(args.includes("--exclude-table-data=public.knowledge_notes"));
  assert.ok(args.includes("--exclude-table-data=public.knowledge_import_batches"));
  assert.ok(args.includes("--no-owner"));
  assert.equal(args[1], "postgresql://user:secret@localhost/db");
});

test("流量估算把未壓縮資料傳輸量直接乘每月次數，不再乘壓縮率", () => {
  const estimate = monthlyTrafficEstimate({ databaseRawBytes: 10_000_000, compressionRatio: 0.4, imageBytesThisCycle: 0, usageResponseBytes: 50_000, usageCallsPerDay: 2 });
  assert.equal(estimate.A_database_per_run, 10_000_000);
  assert.equal(estimate.A_database_monthly, 300_000_000);
  assert.equal(estimate.B_images_monthly, 0);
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

test("30 天保留規則只把超過期限的資料夾移到待刪區", () => {
  assert.deepEqual(retentionCandidates(["2026-11-20", "2026-11-24", "2026-11-25", "2026-12-01", "notes"], new Date("2026-12-25T00:00:00+08:00"), 30), ["2026-11-20", "2026-11-24"]);
});

test("Management API 用量端點使用官方 v2 路徑，不猜測或爬頁", () => {
  const url = buildUsageMeterUrl({ orgSlug: "erick", meter: "egress", startAt: "2026-12-01T00:00:00Z", endAt: "2026-12-26T00:00:00Z" });
  assert.match(url, /^https:\/\/api\.supabase\.com\/v2\/organizations\/erick\/usage\/meters\/egress\?/);
  assert.match(url, /start_at=/);
});

test("沒有 PAT 時用量提醒顯示未啟用並正常結束，不發通知", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  const result = await checkUsage({ env: {}, backupRoot: temp });
  assert.equal(result.status, "disabled");
  assert.equal(result.message, "用量提醒未啟用");
  assert.match(result.reason, /不發 Telegram/);
  assert.deepEqual(thresholdCrossings(4.6, 5), [70, 90]);
});

test("用量通知失敗不會被標成已送出，下一次仍可重試", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  let notifyCalls = 0;
  const fetchImpl = async () => ({ ok: true, json: async () => ({ data: { attributes: { summary: { quantity: 4_000_000_000 } } } }) });
  const notify = async () => { notifyCalls += 1; return { sent: notifyCalls > 1 }; };
  const env = { SUPABASE_ORG_SLUG: "erick", SUPABASE_MANAGEMENT_API_TOKEN: "test", SUPABASE_EGRESS_QUOTA_GB: "5", SUPABASE_LOGS_INGEST_QUOTA_GB: "5" };
  await checkUsage({ env, fetchImpl, notify, backupRoot: temp, now: new Date("2026-12-25T01:00:00Z") });
  await checkUsage({ env, fetchImpl, notify, backupRoot: temp, now: new Date("2026-12-25T02:00:00Z") });
  assert.ok(notifyCalls > 2);
});

test("MD5 以檔案內容計算", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  const file = path.join(temp, "sample");
  await fs.writeFile(file, "abc");
  assert.equal(await md5FilePath(file), "900150983cd24fb0d6963f7d28e17f72");
});

test("本機還原拒絕雲端 connection string，避免誤寫正式庫", async () => {
  await assert.rejects(() => restoreLocal({ backupDir: "/tmp/nope", localDbUrl: "postgresql://db.supabase.co/postgres" }), /只允許 localhost/);
});

test("備份流程使用未壓縮 dump 計算實際傳輸量，並跳過當天第二次備份", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  const binDir = path.join(temp, "bin");
  await fs.mkdir(binDir);
  const pgDump = path.join(binDir, "pg_dump");
  const psql = path.join(binDir, "psql");
  await fs.writeFile(pgDump, '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = "--file" ]; then shift; printf "fake dump!" > "$1"; fi; shift; done\n');
  await fs.writeFile(psql, '#!/bin/sh\ncase "$*" in *pg_tables*) printf "sample\\n";; *"count(*)"*) printf "2\\n";; *"cron.job"*) printf "1\\tjob\\t* * * * *\\tselect 1\\n";; *"vault.secrets"*) printf "backup-key-name\\n";; esac\n');
  await fs.chmod(pgDump, 0o700);
  await fs.chmod(psql, 0o700);
  const envFile = path.join(temp, ".env");
  await fs.writeFile(envFile, `SUPABASE_DB_URL=postgresql://localhost/fake\nPG_DUMP_BIN=${pgDump}\nPSQL_BIN=${psql}\n`);
  const backupRoot = path.join(temp, "backups");
  const result = await runBackup({ envFile, backupRoot, noTelegram: true, now: new Date("2026-12-25T04:00:00+08:00") });
  assert.equal(result.archive_md5.length, 32);
  assert.equal(result.public_table_counts.sample, 2);
  assert.equal(result.database_transfer_bytes, 10);
  assert.equal(result.actual_transfer_bytes, 10);
  assert.equal(result.traffic_estimate.A_database_per_run, 10);
  assert.ok((await fs.stat(path.join(backupRoot, "2026-12-25", result.archive))).size > 0, "archive exists");
  assert.equal(await hasSuccessfulBackup(backupRoot, "2026-12-25"), true);
  const rerun = await runBackup({ envFile, backupRoot, noTelegram: true, now: new Date("2026-12-25T20:00:00+08:00") });
  assert.equal(rerun.skipped, true);
});

test("第一次圖片只建立 skipped_existing manifest，不下載既有圖片", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  let downloads = 0;
  const result = await syncImages({
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
    backupRoot: temp,
    fetchImpl: async (url) => {
      if (String(url).includes("/rest/v1/storage.objects")) return { ok: true, json: async () => [{ bucket_id: "social-images", name: "first.jpg", metadata: { size: 700_000_000 }, etag: "a" }] };
      downloads += 1;
      return { ok: true, body: ReadableStream.from([Buffer.from("not downloaded")]) };
    },
  });
  assert.equal(result.status, "initialized");
  assert.equal(result.skipped_existing, 1);
  assert.equal(downloads, 0);
  const manifest = JSON.parse(await fs.readFile(path.join(temp, "storage", ".manifest.json"), "utf8"));
  assert.equal(manifest.objects["social-images/first.jpg"].status, "skipped_existing");
});

test("之後只下載新圖片，且下載前把資料庫與圖片合計流量一起檢查", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  const baseEnv = { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" };
  const list = [
    { bucket_id: "social-images", name: "old.jpg", metadata: { size: 3 }, etag: "a" },
    { bucket_id: "social-images", name: "new.jpg", metadata: { size: 3 }, etag: "b" },
  ];
  let downloads = 0;
  await fs.mkdir(path.join(temp, "storage"), { recursive: true });
  await fs.writeFile(path.join(temp, "storage", ".manifest.json"), JSON.stringify({
    bucket: "social-images",
    objects: { "social-images/old.jpg": { ...list[0], status: "skipped_existing" } },
  }));
  const next = await syncImages({ env: baseEnv, backupRoot: temp, databaseBytesThisCycle: 10, fetchImpl: async (url) => {
    if (String(url).includes("/rest/v1/storage.objects")) return { ok: true, json: async () => list };
    downloads += 1;
    return { ok: true, body: ReadableStream.from([Buffer.from("new")]) };
  } });
  assert.equal(next.status, "synced");
  assert.equal(downloads, 1);
  const tooLargeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  await fs.mkdir(path.join(tooLargeRoot, "storage"), { recursive: true });
  await fs.writeFile(path.join(tooLargeRoot, "storage", ".manifest.json"), JSON.stringify({ objects: { "social-images/old.jpg": list[0] } }));
  await assert.rejects(() => syncImages({ env: baseEnv, backupRoot: tooLargeRoot, databaseBytesThisCycle: 360_000_000, fetchImpl: async (url) => String(url).includes("/rest/v1/storage.objects")
    ? { ok: true, json: async () => [{ ...list[0] }, { bucket_id: "social-images", name: "too-large.jpg", metadata: { size: 200_000_000 }, etag: "c" }] }
    : { ok: true, body: ReadableStream.from([Buffer.from("must not download")]) } }), /超過本月 0.5 GB/);
});

test("setup-connection 驗證 postgresql://、替換並 encode 密碼、保留其他設定並把檔案設成 600", async () => {
  assert.equal(validateConnectionString("postgresql://user:pw@localhost/db"), "postgresql://user:pw@localhost/db");
  assert.throws(() => validateConnectionString("https://example.com"), /postgresql:\/\//);
  assert.equal(hasPasswordPlaceholder("postgresql://postgres:[YOUR-PASSWORD]@localhost/db"), true);
  assert.equal(fillPasswordPlaceholder("postgresql://postgres:[YOUR-PASSWORD]@localhost/db", "p@ss/word"), "postgresql://postgres:p%40ss%2Fword@localhost/db");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "supabase-backup-test-"));
  const envFile = path.join(temp, ".env.local");
  assert.match(updateEnvText("FOO=bar\nSUPABASE_DB_URL=old\n", "postgresql://new/db"), /FOO=bar\nSUPABASE_DB_URL=postgresql:\/\/new\/db\n/);
  await writeConnectionString(envFile, "postgresql://new/db");
  assert.equal((await fs.stat(envFile)).mode & 0o777, 0o600);
  assert.match(await fs.readFile(envFile, "utf8"), /^SUPABASE_DB_URL=postgresql:\/\/new\/db/m);
});

test("setup-connection 的 schema-only 連線測試不輸出連線字串", async () => {
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    process.nextTick(() => child.emit("close", 0, null));
    return child;
  };
  const result = await runSchemaOnlyTest({ connectionString: "postgresql://user:pw@localhost/db", spawnImpl: fakeSpawn });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(buildSchemaOnlyArgs("postgresql://user:pw@localhost/db").slice(2, 5), ["--schema-only", "--schema=public", "--no-owner"]);
});

test("setup-connection 顯示 pg_dump 與伺服器版本並明確判斷相容性", async () => {
  assert.equal(parsePostgresMajor("pg_dump (PostgreSQL) 17.12"), 17);
  assert.equal(parsePostgresMajor("PostgreSQL 16.4 on arm64"), 16);
  assert.equal(comparePostgresVersions("pg_dump (PostgreSQL) 17.12", "PostgreSQL 17.6").compatible, true);
  assert.equal(comparePostgresVersions("pg_dump (PostgreSQL) 15.12", "PostgreSQL 17.6").compatible, false);
  const fakeSpawn = (command) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    process.nextTick(() => {
      child.stdout.emit("data", Buffer.from(command.endsWith("pg_dump") ? "pg_dump (PostgreSQL) 17.12" : "PostgreSQL 17.6 on arm64"));
      child.emit("close", 0, null);
    });
    return child;
  };
  const versions = await getVersions({ connectionString: "postgresql://user:pw@localhost/db", spawnImpl: fakeSpawn });
  assert.equal(versions.ok, true);
  assert.match(versions.message, /同為 PostgreSQL 17/);
  const incompatible = comparePostgresVersions("pg_dump (PostgreSQL) 15.12", "PostgreSQL 17.6 on arm64");
  assert.equal(incompatible.compatible, false);
  assert.match(incompatible.message, /版本不相容/);
});
