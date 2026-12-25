#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BACKUP_ROOT, loadEnvFile, mergeRuntimeEnv, redactText } from "./backup-lib.mjs";
import { runBackup, sendTelegram } from "./backup.mjs";

const DEFAULT_ENV_FILE = process.env.SUPABASE_BACKUP_ENV_FILE || "/Volumes/4T/Frontend Dashboard/.env.local";

async function acquireLock(backupRoot) {
  const lockDir = path.join(backupRoot, ".lock");
  await fs.mkdir(backupRoot, { recursive: true });
  try {
    await fs.mkdir(lockDir);
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let pid = null;
    try { pid = Number((await fs.readFile(path.join(lockDir, "pid"), "utf8")).trim()); } catch {}
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); return { acquired: false, lockDir, pid }; } catch (probeError) {
        if (probeError?.code !== "ESRCH") return { acquired: false, lockDir, pid };
      }
    }
    await fs.rm(lockDir, { recursive: true, force: true });
    await fs.mkdir(lockDir);
  }
  await fs.writeFile(path.join(lockDir, "pid"), `${process.pid}\n`, { mode: 0o600 });
  await fs.writeFile(path.join(lockDir, "started_at"), `${new Date().toISOString()}\n`, { mode: 0o600 });
  return { acquired: true, lockDir, pid: process.pid };
}

async function releaseLock(lock) {
  if (!lock?.acquired) return;
  await fs.rm(lock.lockDir, { recursive: true, force: true });
}

export async function runLaunchdBackup({ backupRoot = process.env.SUPABASE_BACKUP_ROOT || BACKUP_ROOT, envFile = DEFAULT_ENV_FILE, noTelegram = false } = {}) {
  const lock = await acquireLock(backupRoot);
  if (!lock.acquired) return { skipped: true, reason: `已有備份程序執行中（PID ${lock.pid}），這次跳過` };
  try {
    return await runBackup({ backupRoot, envFile, noTelegram });
  } finally {
    await releaseLock(lock);
  }
}

async function main() {
  const backupRoot = process.env.SUPABASE_BACKUP_ROOT || BACKUP_ROOT;
  const envFile = process.env.SUPABASE_BACKUP_ENV_FILE || DEFAULT_ENV_FILE;
  try {
    const result = await runLaunchdBackup({ backupRoot, envFile });
    console.log(JSON.stringify({ date: result.date, skipped: result.skipped ?? false, last_successful_date: result.last_successful_date, elapsed_days: result.elapsed_days, reason: result.reason, archive: result.archive, archive_bytes: result.archive_bytes, database_transfer_bytes: result.database_transfer_bytes, actual_transfer_bytes: result.actual_transfer_bytes, estimated_monthly_transfer_bytes: result.estimated_monthly_transfer_bytes, traffic_warning: result.traffic_warning, archive_md5: result.archive_md5, image_sync: result.image_sync, retention_moved: result.retention_moved, telegram_sent: result.telegram?.sent ?? false }, null, 2));
  } catch (error) {
    const message = redactText(error.message);
    console.error(`Supabase 備份失敗：${message}`);
    try {
      const env = mergeRuntimeEnv(await loadEnvFile(envFile));
      await sendTelegram(env, `Supabase 備份失敗\n原因：${message}`);
    } catch (notifyError) {
      console.error(`失敗通知也未送出：${redactText(notifyError.message)}`);
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
