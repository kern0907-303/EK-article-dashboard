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
  MONTHLY_TRAFFIC_CAP_BYTES,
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
  const args = { images: false, noTelegram: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--env-file") args.envFile = argv[++index];
    else if (arg === "--backup-root") args.backupRoot = argv[++index];
    else if (arg === "--images") args.images = true;
    else if (arg === "--no-telegram") args.noTelegram = true;
    else if (arg === "--help") args.help = true;
    else throw new Error(`不認得的參數：${arg}`);
  }
  return args;
}

function printHelp() {
  console.log(`每日 Supabase 備份\n\n用法：node backup.mjs [--env-file 路徑] [--backup-root 路徑] [--images] [--no-telegram]\n\n第一次圖片執行只建立 skipped_existing 清單，不下載既有圖片；之後只下載新檔。`);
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

async function listStorageObjects(connectionString, psqlTool) {
  const sql = `select coalesce(json_agg(json_build_object('bucket_id', bucket_id, 'name', name, 'metadata', metadata) order by name)::text, '[]') from storage.objects where bucket_id = '${IMAGE_BUCKET}';`;
  const output = await runTextCommand(psqlTool, psqlArgs(connectionString, sql));
  try {
    const rows = JSON.parse(output.trim() || "[]");
    return Array.isArray(rows) ? rows.map(normalizeStorageObject) : [];
  } catch {
    throw new Error("讀取 Storage 清單失敗：psql 回傳不是 JSON");
  }
}

async function syncImages({ env, connectionString, psqlTool = DEFAULT_PSQL_TOOL, backupRoot, databaseBytesThisCycle = 0, fetchImpl = fetch, listObjects = null }) {
  const storageDir = path.join(backupRoot, "storage", IMAGE_BUCKET);
  const manifestPath = path.join(backupRoot, "storage", ".manifest.json");
  await fs.mkdir(storageDir, { recursive: true });
  const remoteObjects = await (listObjects ? listObjects() : listStorageObjects(connectionString, psqlTool));
  let localManifest = null;
  try { localManifest = JSON.parse(await fs.readFile(manifestPath, "utf8")); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  if (!localManifest) {
    const objects = Object.fromEntries(remoteObjects.map((object) => [storageObjectKey(object), {
      ...object,
      status: "skipped_existing",
      skipped_existing_at: new Date().toISOString(),
    }]));
    await writeJson(manifestPath, { bucket: IMAGE_BUCKET, updated_at: new Date().toISOString(), objects });
    return {
      status: "initialized",
      skipped_existing: remoteObjects.length,
      pendingCount: 0,
      pendingBytes: 0,
      reason: "第一次只建立 Storage 清單並標記 skipped_existing，沒有下載既有圖片",
    };
  }
  const pending = diffStorageObjects(remoteObjects, localManifest);
  const pendingBytes = pending.reduce((sum, item) => sum + item.size, 0);
  if (pending.length) {
    const traffic = monthlyTrafficEstimate({ databaseRawBytes: databaseBytesThisCycle, imageBytesThisCycle: pendingBytes });
    if (!traffic.withinCap) throw new Error(`資料庫與圖片增量合計推估 ${formatBytes(traffic.total)} 超過本月 0.5 GB 備份流量上限，已停止下載`);
  }
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
  const supabaseUrl = resolveSupabaseUrl(env);
  if (!apiKey || !supabaseUrl) throw new Error("下載新增圖片缺少 Supabase Storage URL 或金鑰");
  const objects = { ...(localManifest.objects || {}) };
  let downloadedBytes = 0;
  for (const object of pending) {
    let temporary;
    try {
      const destination = safeJoin(storageDir, object.name);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      temporary = `${destination}.part`;
      const response = await fetchImpl(imageApiUrl(supabaseUrl, IMAGE_BUCKET, object.name), { headers: { apikey: apiKey, authorization: `Bearer ${apiKey}` } });
      if (!response.ok || !response.body) throw new Error(`下載圖片失敗：${object.name}，HTTP ${response.status}`);
      await pipeline(response.body, createWriteStream(temporary, { mode: 0o600 }));
      const actualSize = await fileSize(temporary);
      downloadedBytes += actualSize;
      if (object.size && actualSize !== object.size) throw new Error(`圖片大小不符：${object.name}`);
      await fs.rename(temporary, destination);
      objects[storageObjectKey(object)] = { ...object, downloaded_at: new Date().toISOString(), local_size: actualSize };
    } catch (error) {
      if (temporary) await fs.rm(temporary, { force: true });
      error.downloadedBytes = downloadedBytes;
      throw error;
    }
  }
  await writeJson(manifestPath, { bucket: IMAGE_BUCKET, updated_at: new Date().toISOString(), objects });
  return { status: "synced", pendingCount: pending.length, pendingBytes, downloadedBytes };
}

async function moveOldBackups(backupRoot, today) {
  const entries = await fs.readdir(backupRoot, { withFileTypes: true });
  const old = retentionCandidates(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name), new Date(`${today}T00:00:00+08:00`), 30);
  const target = path.join(backupRoot, "_to_delete");
  await fs.mkdir(target, { recursive: true });
  for (const date of old) await fs.rename(path.join(backupRoot, date), path.join(target, date));
  return old;
}

export async function hasSuccessfulBackup(backupRoot, date) {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(backupRoot, date, "manifest.json"), "utf8"));
    return manifest.status === "success";
  } catch (error) {
    if (error?.code === "ENOENT" || error instanceof SyntaxError) return false;
    throw error;
  }
}

export async function latestSuccessfulBackupDate(backupRoot) {
  let entries;
  try {
    entries = await fs.readdir(backupRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const dates = entries
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const date of dates) {
    if (await hasSuccessfulBackup(backupRoot, date)) return date;
  }
  return null;
}

export function daysSinceBackup(lastDate, currentDate) {
  const last = Date.parse(`${lastDate}T00:00:00+08:00`);
  const current = Date.parse(`${currentDate}T00:00:00+08:00`);
  if (!Number.isFinite(last) || !Number.isFinite(current)) return null;
  return Math.floor((current - last) / (24 * 60 * 60 * 1000));
}

export async function recentBackupDecision(backupRoot, currentDate, intervalDays = 3) {
  const lastDate = await latestSuccessfulBackupDate(backupRoot);
  if (!lastDate) return { skip: false, lastDate: null, elapsedDays: null };
  const elapsedDays = daysSinceBackup(lastDate, currentDate);
  return {
    skip: elapsedDays !== null && elapsedDays < intervalDays,
    lastDate,
    elapsedDays,
  };
}

async function runBackup({ envFile = DEFAULT_ENV_FILE, backupRoot = BACKUP_ROOT, images = false, noTelegram = false, now = new Date() } = {}) {
  const date = taipeiDateString(now);
  const recent = await recentBackupDecision(backupRoot, date, 3);
  if (recent.skip) {
    return { date, skipped: true, last_successful_date: recent.lastDate, elapsed_days: recent.elapsedDays, reason: "距離上一次成功備份未滿 3 天，不連線、不傳輸" };
  }
  await fs.mkdir(backupRoot, { recursive: true });
  const fileEnv = await loadEnvFile(envFile);
  const env = mergeRuntimeEnv(fileEnv);
  const connection = resolveConnectionString(env);
  if (!connection) throw new Error("找不到資料庫連線字串；請在 4T 設定檔加入 SUPABASE_DB_URL（不放進 Git）");
  const backupDir = path.join(backupRoot, date);
  const metadataDir = path.join(backupDir, "metadata");
  await fs.mkdir(metadataDir, { recursive: true });
  const dumpPath = path.join(backupDir, "public.dump");
  const psqlTool = env.PSQL_BIN || DEFAULT_PSQL_TOOL;
  const pgDumpTool = env.PG_DUMP_BIN || DEFAULT_DB_TOOL;
  await runCommand(pgDumpTool, pgDumpArgs(connection.value, dumpPath));
  const databaseTransferBytes = await fileSize(dumpPath);
  const counts = await collectPublicTableCounts(connection.value, psqlTool);
  await writeJson(path.join(metadataDir, "public-table-counts.json"), counts);
  const metadataNotes = await exportMetadata(connection.value, metadataDir, psqlTool);
  const archivePath = path.join(backupDir, backupArchiveName(date));
  await createArchive(backupDir, archivePath);
  const archiveBytes = await fileSize(archivePath);
  const archiveMd5 = await md5FilePath(archivePath);
  const trafficEstimate = monthlyTrafficEstimate({ databaseRawBytes: databaseTransferBytes, imageBytesThisCycle: 0 });
  const trafficWarning = trafficEstimate.total >= MONTHLY_TRAFFIC_CAP_BYTES * 0.8
    ? `流量提醒：推估每月傳輸量 ${formatBytes(trafficEstimate.total)} 已達上限的 80% 以上`
    : null;
  const result = {
    status: "success",
    date,
    created_at: new Date().toISOString(),
    archive: path.basename(archivePath),
    archive_bytes: archiveBytes,
    archive_md5: archiveMd5,
    database_transfer_bytes: databaseTransferBytes,
    actual_transfer_bytes: databaseTransferBytes,
    estimated_monthly_transfer_bytes: trafficEstimate.total,
    traffic_warning: trafficWarning,
    public_table_counts: counts,
    metadata_notes: metadataNotes,
    image_sync: null,
    traffic_estimate: trafficEstimate,
  };
  if (images) {
    if (!trafficEstimate.withinCap) {
      result.image_sync = { status: "skipped", pendingCount: 0, pendingBytes: 0, downloadedBytes: 0, reason: `資料庫備份未壓縮傳輸量 ${formatBytes(databaseTransferBytes)} 推估每月傳輸量超過 0.5 GB，已停止圖片下載` };
    } else {
      try {
        result.image_sync = await syncImages({ env, connectionString: connection.value, psqlTool, backupRoot, databaseBytesThisCycle: databaseTransferBytes });
      } catch (error) {
        result.image_sync = { status: "failed", pendingCount: 0, pendingBytes: 0, downloadedBytes: Number(error.downloadedBytes) || 0, reason: redactText(error.message) };
      }
    }
    if (result.image_sync) {
      const downloadedBytes = Number(result.image_sync.downloadedBytes) || 0;
      result.actual_transfer_bytes = databaseTransferBytes + downloadedBytes;
      result.traffic_estimate = monthlyTrafficEstimate({ databaseRawBytes: databaseTransferBytes, imageBytesThisCycle: downloadedBytes });
      result.estimated_monthly_transfer_bytes = result.traffic_estimate.total;
      result.traffic_warning = result.traffic_estimate.total >= MONTHLY_TRAFFIC_CAP_BYTES * 0.8
        ? `流量提醒：推估每月傳輸量 ${formatBytes(result.traffic_estimate.total)} 已達上限的 80% 以上`
        : result.traffic_warning;
    }
  }
  await writeJson(path.join(backupDir, "manifest.json"), result);
  const moved = await moveOldBackups(backupRoot, date);
  result.retention_moved = moved;
  await writeJson(path.join(backupDir, "manifest.json"), result);
  if (!noTelegram) {
    try {
      const warnings = [result.traffic_warning, result.image_sync?.reason ? `圖片：${result.image_sync.reason}` : null].filter(Boolean).join("\n");
      result.telegram = await sendTelegram(env, `Supabase 備份成功\n日期：${date}\n本次實際傳輸量：${formatBytes(result.actual_transfer_bytes)}\n推估每月傳輸量：${formatBytes(result.estimated_monthly_transfer_bytes)}\n儲存壓縮檔：${formatBytes(archiveBytes)}\nMD5：${archiveMd5}${warnings ? `\n${warnings}` : ""}`);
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
    console.log(JSON.stringify({ date: result.date, skipped: result.skipped ?? false, last_successful_date: result.last_successful_date, elapsed_days: result.elapsed_days, reason: result.reason, archive: result.archive, archive_bytes: result.archive_bytes, database_transfer_bytes: result.database_transfer_bytes, actual_transfer_bytes: result.actual_transfer_bytes, estimated_monthly_transfer_bytes: result.estimated_monthly_transfer_bytes, traffic_warning: result.traffic_warning, archive_md5: result.archive_md5, image_sync: result.image_sync, retention_moved: result.retention_moved, telegram_sent: result.telegram?.sent ?? false }, null, 2));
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
