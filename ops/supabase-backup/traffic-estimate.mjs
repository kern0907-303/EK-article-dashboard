#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MONTHLY_TRAFFIC_CAP_BYTES, formatBytes, monthlyTrafficEstimate } from "./backup-lib.mjs";

export async function readLatestDatabaseTransferBytes(backupRoot = process.env.SUPABASE_BACKUP_ROOT || "/Volumes/4T/backups/supabase") {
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
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(backupRoot, date, "manifest.json"), "utf8"));
      const bytes = Number(manifest.database_transfer_bytes);
      if (manifest.status === "success" && Number.isFinite(bytes) && bytes > 0) return { bytes, date };
    } catch (error) {
      if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
  }
  return null;
}

const main = async () => {
  const latest = await readLatestDatabaseTransferBytes();
  const databaseRawBytes = latest?.bytes ?? 14_000_000;
  const estimate = monthlyTrafficEstimate({
    databaseRawBytes,
    databaseRuns: 30,
    imageBytesThisCycle: 0,
    usageResponseBytes: 50_000,
    usageCallsPerDay: 2,
    daysPerMonth: 30,
  });
  console.log(JSON.stringify({
    assumptions: {
      database_raw: latest
        ? "最近一次成功 manifest " + latest.date + " 的未壓縮 database_transfer_bytes"
        : "14 MB public 業務資料上限估計（2026-12-25 估計，尚無成功 manifest）",
      images: "本計費週期延後，0 bytes",
      usage: "每天 egress + logs_ingested 各 1 次，每次保守 50 KB",
    },
    A_database_per_run: formatBytes(estimate.A_database_per_run) + " (" + estimate.A_database_per_run + " bytes)",
    A_database_monthly: formatBytes(estimate.A_database_monthly) + " (" + estimate.A_database_monthly + " bytes)",
    B_images_monthly: formatBytes(estimate.B_images_monthly) + " (" + estimate.B_images_monthly + " bytes)",
    C_usage_monthly: formatBytes(estimate.C_usage_monthly) + " (" + estimate.C_usage_monthly + " bytes)",
    total: formatBytes(estimate.total) + " (" + estimate.total + " bytes)",
    cap: formatBytes(MONTHLY_TRAFFIC_CAP_BYTES) + " (" + MONTHLY_TRAFFIC_CAP_BYTES + " bytes)",
    withinCap: estimate.withinCap,
  }, null, 2));
  if (!estimate.withinCap) process.exitCode = 1;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
