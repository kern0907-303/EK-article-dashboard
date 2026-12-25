#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import {
  BACKUP_ROOT,
  IMAGE_BUCKET,
  backupArchiveName,
  diffStorageObjects,
  fileSize,
  formatBytes,
  loadEnvFile,
  md5FilePath,
  mergeRuntimeEnv,
  monthlyTrafficEstimate,
  normalizeStorageObject,
  pgDumpArgs,
  psqlArgs,
  redactText,
  resolveConnectionString,
  resolveSupabaseUrl,
  retentionCandidates,
  safeJoin,
  storageObjectKey,
  taipeiDateString,
} from "./backup-lib.mjs";

const DEFAULT_ENV_FILE = process.env.SUPABASE_BACKUP_ENV_FILE || "/Volumes/4T/Frontend Dashboard/.env.local";
const DEFAULT_DB_TOOL = "/opt/homebrew/bin/pg_dump";
const DEFAULT_PSQL_TOOL = "/opt/homebrew/bin/psql";

function parseArgs(argv) {
  const args = { images: false, allowFullImageBootstrap: false, noTelegram: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--env-file") args.envFile = argv[++index];
    else if (arg === "--backup-root") args.backupRoot = argv[++index];
    else if (arg === "--images") args.images = true;
    else if (arg === "--allow-full-image-bootstrap") args.allowFullImageBootstrap = true;
    else if (arg === "--no-telegram") args.noTelegram = true;
    else if (arg === "--help") args.help = true;
    else throw new Error(`不認得的參數：${arg}`);
  }
  return args;
}

function printHelp() {
  console.log(`每日 Supabase 備份\n\n用法：node backup.mjs [--env-file 路徑] [--backup-root 路徑] [--images] [--allow-full-image-bootstrap] [--no-telegram]\n\n圖片第一次完整同步必須明確帶 --allow-full-image-bootstrap，且會先做流量上限檢查。`);
}

async function runCommand(command, args, { cwd, stdoutFile } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", stdoutFile ? "pipe" : "ignore", "pipe"] });
    const stderr = [];
    child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    const output = stdoutFile ? createWriteStream(stdoutFile, { mode: 0o600 }) : null;
    if (output) child.stdout.pipe(output);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (output) output.close();
      if (code === 0) return resolve({ code, signal, stderr: Buffer.concat(stderr).toString("utf8") });
      const reason = signal ? `以 ${signal} 結束` : `退出碼 ${code}`;
      reject(new Error(`${command} ${reason}：${redactText(Buffer.concat(stderr).toString("utf8"))}`));
    });
  });
}

async function runTextCommand(command, args, options = {}) {
  const chunks = [];
  const errorChunks = [];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => errorChunks.push(Buffer.from(chunk)));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) return resolve(Buffer.concat(chunks).toString("utf8"));
      reject(new Error(`${command} ${signal ? `以 ${signal} 結束` : `退出碼 ${code}`}：${redactText(Buffer.concat(errorChunks).toString("utf8"))}`));
    });
  });
}

async function writeJson(filePath, value) {
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

async function collectPublicTableCounts(connectionString, psqlTool) {
  const tableText = await runTextCommand(psqlTool, psqlArgs(connectionString, "select tablename from pg_tables where schemaname = 'public' order by tablename;"));
  const tables = tableText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const counts = {};
  for (const table of tables) {
    const identifier = table.replaceAll('"', '""');
    const result = await runTextCommand(psqlTool, psqlArgs(connectionString, `select count(*) from public."${identifier}";`));
    counts[table] = Number(result.trim());
  }
  return counts;
}

async function exportMetadata(connectionString, metadataDir, psqlTool) {
  const schedulesSql = "select jobid || E'\\t' || jobname || E'\\t' || schedule || E'\\t' || command from cron.job order by jobid;";
  const vaultSql = "select name from vault.secrets order by name;";
  const records = [
    ["schedules.tsv", schedulesSql, "排程清單"],
    ["vault-secret-names.tsv", vaultSql, "保險箱名稱清單"],
  ];
  const notes = [];
  for (const [fileName, sql, label] of records) {
    try {
      const output = await runTextCommand(psqlTool, psqlArgs(connectionString, sql));
      await fs.writeFile(path.join(metadataDir, fileName), output, { mode: 0o600 });
    } catch (error) {
      const note = `${label}無法讀取：${redactText(error.message)}`;
      notes.push(note);
      await fs.writeFile(path.join(metadataDir, fileName), `${note}\n`, { mode: 0o600 });
    }
  }
  return notes;
}

async function createArchive(backupDir, archivePath) {
  const parent = path.dirname(backupDir);
  const base = path.basename(backupDir);
  await runCommand("/usr/bin/tar", ["-czf", archivePath, "--exclude", path.basename(archivePath), base], { cwd: parent });
}

async function sendTelegram(env, text) {
  const token = env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID || env.ERICK_TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { sent: false, reason: "未設定 Telegram 備份通知設定" };
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!response.ok) throw new Error(`Telegram 通知失敗：HTTP ${response.status}`);
  return { sent: true };
}

function imageApiUrl(supabaseUrl, bucket, objectName) {
  return `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/${encodeURIComponent(bucket)}/${objectName.split("/").map(encodeURIComponent).join("/")}`;
}

async function listStorageObjects(env, fetchImpl = fetch) {
  const supabaseUrl = resolveSupabaseUrl(env);
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !apiKey) throw new Error("缺少 Supabase Storage 清單所需設定");
  const endpoint = `${supabaseUrl.replace(/\/$/, "")}/rest/v1/storage.objects?select=bucket_id,name,metadata,etag&bucket_id=eq.${encodeURIComponent(IMAGE_BUCKET)}&limit=10000`;
  const response = await fetchImpl(endpoint, { headers: { apikey: apiKey, authorization: `Bearer ${apiKey}` } });
  if (!response.ok) throw new Error(`讀取 Storage 清單失敗：HTTP ${response.status}`);
  const rows = await response.json();
  return Array.isArray(rows) ? rows.map(normalizeStorageObject) : [];
}

async function syncImages({ env, backupRoot, allowFullImageBootstrap, databaseBytesThisCycle = 0, fetchImpl = fetch, now = new Date() }) {
  const storageDir = path.join(backupRoot, "storage", IMAGE_BUCKET);
  const manifestPath = path.join(backupRoot, "storage", ".manifest.json");
  await fs.mkdir(storageDir, { recursive: true });
  const remoteObjects = await listStorageObjects(env, fetchImpl);
  let localManifest = { objects: {} };
  try { localManifest = JSON.parse(await fs.readFile(manifestPath, "utf8")); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  const pending = diffStorageObjects(remoteObjects, localManifest);
  const pendingBytes = pending.reduce((sum, item) => sum + item.size, 0);
  if (!Object.keys(localManifest.objects || {}).length && pending.length > 0 && !allowFullImageBootstrap) {
    const inventoryPath = path.join(backupRoot, "storage", `remote-inventory-${taipeiDateString(now)}.json`);
    await writeJson(inventoryPath, { bucket: IMAGE_BUCKET, generated_at: new Date().toISOString(), objects: remoteObjects, pending_bytes: pendingBytes, deferred: true });
    return { status: "deferred", reason: "第一次完整圖片同步等下一個計費週期第一天；本次沒有下載", pendingCount: pending.length, pendingBytes };
  }
  if (pending.length) {
    const traffic = monthlyTrafficEstimate({ databaseRawBytes: databaseBytesThisCycle, compressionRatio: 1, imageBytesThisCycle: pendingBytes });
    if (!traffic.withinCap) throw new Error(`資料庫與圖片增量合計推估 ${formatBytes(traffic.total)} 超過本月 0.5 GB 備份流量上限，已停止下載`);
  }
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
  const supabaseUrl = resolveSupabaseUrl(env);
  const objects = { ...(localManifest.objects || {}) };
  for (const object of pending) {
    const destination = safeJoin(storageDir, object.name);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.part`;
    const response = await fetchImpl(imageApiUrl(supabaseUrl, IMAGE_BUCKET, object.name), { headers: { apikey: apiKey, authorization: `Bearer ${apiKey}` } });
    if (!response.ok || !response.body) throw new Error(`下載圖片失敗：${object.name}，HTTP ${response.status}`);
    await pipeline(response.body, createWriteStream(temporary, { mode: 0o600 }));
    const actualSize = await fileSize(temporary);
    if (object.size && actualSize !== object.size) throw new Error(`圖片大小不符：${object.name}`);
    await fs.rename(temporary, destination);
    objects[storageObjectKey(object)] = { ...object, downloaded_at: new Date().toISOString(), local_size: actualSize };
  }
  await writeJson(manifestPath, { bucket: IMAGE_BUCKET, updated_at: new Date().toISOString(), objects });
  return { status: "synced", pendingCount: pending.length, pendingBytes };
}

async function moveOldBackups(backupRoot, today) {
  const entries = await fs.readdir(backupRoot, { withFileTypes: true });
  const old = retentionCandidates(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name), new Date(`${today}T00:00:00+08:00`), 30);
  const target = path.join(backupRoot, "_to_delete");
  await fs.mkdir(target, { recursive: true });
  for (const date of old) await fs.rename(path.join(backupRoot, date), path.join(target, date));
  return old;
}

async function runBackup({ envFile = DEFAULT_ENV_FILE, backupRoot = BACKUP_ROOT, images = false, allowFullImageBootstrap = false, noTelegram = false, now = new Date() } = {}) {
  await fs.mkdir(backupRoot, { recursive: true });
  const fileEnv = await loadEnvFile(envFile);
  const env = mergeRuntimeEnv(fileEnv);
  const connection = resolveConnectionString(env);
  if (!connection) throw new Error("找不到資料庫連線字串；請在 4T 設定檔加入 SUPABASE_DB_URL（不放進 Git）");
  const date = taipeiDateString(now);
  const backupDir = path.join(backupRoot, date);
  const metadataDir = path.join(backupDir, "metadata");
  await fs.mkdir(metadataDir, { recursive: true });
  const dumpPath = path.join(backupDir, "public.dump");
  const psqlTool = env.PSQL_BIN || DEFAULT_PSQL_TOOL;
  const pgDumpTool = env.PG_DUMP_BIN || DEFAULT_DB_TOOL;
  await runCommand(pgDumpTool, pgDumpArgs(connection.value, dumpPath));
  const counts = await collectPublicTableCounts(connection.value, psqlTool);
  await writeJson(path.join(metadataDir, "public-table-counts.json"), counts);
  const metadataNotes = await exportMetadata(connection.value, metadataDir, psqlTool);
  const archivePath = path.join(backupDir, backupArchiveName(date));
  await createArchive(backupDir, archivePath);
  const archiveBytes = await fileSize(archivePath);
  const archiveMd5 = await md5FilePath(archivePath);
  const trafficEstimate = monthlyTrafficEstimate({ databaseRawBytes: archiveBytes, compressionRatio: 1, imageBytesThisCycle: 0 });
  if (!trafficEstimate.withinCap) {
    throw new Error(`資料庫備份實際壓縮檔 ${formatBytes(archiveBytes)} 推估每月流量超過 0.5 GB，已停止後續同步`);
  }
  const result = {
    date,
    created_at: new Date().toISOString(),
    archive: path.basename(archivePath),
    archive_bytes: archiveBytes,
    archive_md5: archiveMd5,
    public_table_counts: counts,
    metadata_notes: metadataNotes,
    image_sync: null,
    traffic_estimate: trafficEstimate,
  };
  if (images) {
    result.image_sync = await syncImages({ env, backupRoot, allowFullImageBootstrap, databaseBytesThisCycle: archiveBytes, now });
    if (result.image_sync.status === "synced") result.traffic_estimate = monthlyTrafficEstimate({ databaseRawBytes: archiveBytes, compressionRatio: 1, imageBytesThisCycle: result.image_sync.pendingBytes });
  }
  await writeJson(path.join(backupDir, "manifest.json"), result);
  const moved = await moveOldBackups(backupRoot, date);
  result.retention_moved = moved;
  await writeJson(path.join(backupDir, "manifest.json"), result);
  if (!noTelegram) {
    try {
      result.telegram = await sendTelegram(env, `Supabase 備份成功\n日期：${date}\n壓縮檔：${formatBytes(archiveBytes)}\nMD5：${archiveMd5}${result.image_sync?.status === "deferred" ? `\n圖片：${result.image_sync.reason}` : ""}`);
    } catch (error) {
      result.telegram = { sent: false, reason: redactText(error.message) };
      await writeJson(path.join(backupDir, "manifest.json"), result);
    }
  } else result.telegram = { sent: false, reason: "測試或明確停用" };
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return printHelp();
  try {
    const result = await runBackup(args);
    console.log(JSON.stringify({ date: result.date, archive: result.archive, archive_bytes: result.archive_bytes, archive_md5: result.archive_md5, image_sync: result.image_sync, retention_moved: result.retention_moved, telegram_sent: result.telegram?.sent ?? false }, null, 2));
  } catch (error) {
    const message = redactText(error.message);
    console.error(`Supabase 備份失敗：${message}`);
    try {
      const fileEnv = await loadEnvFile(args.envFile || DEFAULT_ENV_FILE);
      if (!args.noTelegram) await sendTelegram(mergeRuntimeEnv(fileEnv), `Supabase 備份失敗\n原因：${message}`);
    } catch (notifyError) {
      console.error(`失敗通知也未送出：${redactText(notifyError.message)}`);
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

export { collectPublicTableCounts, listStorageObjects, moveOldBackups, runBackup, sendTelegram, syncImages };
