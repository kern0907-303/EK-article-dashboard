#!/usr/bin/env node
import { MONTHLY_TRAFFIC_CAP_BYTES, formatBytes, monthlyTrafficEstimate } from "./backup-lib.mjs";

const estimate = monthlyTrafficEstimate({
  databaseRawBytes: 30_000_000,
  compressionRatio: 0.4,
  databaseRuns: 30,
  imageBytesThisCycle: 0,
  usageResponseBytes: 50_000,
  usageCallsPerDay: 2,
  daysPerMonth: 30,
});

console.log(JSON.stringify({
  assumptions: {
    database_raw: "30 MB public 業務資料上限估計",
    compression_ratio: 0.4,
    images: "本計費週期延後，0 bytes",
    usage: "每天 egress + logs_ingested 各 1 次，每次保守 50 KB",
  },
  A_database_per_run: `${formatBytes(estimate.A_database_per_run)} (${estimate.A_database_per_run} bytes)`,
  A_database_monthly: `${formatBytes(estimate.A_database_monthly)} (${estimate.A_database_monthly} bytes)`,
  B_images_monthly: `${formatBytes(estimate.B_images_monthly)} (${estimate.B_images_monthly} bytes)`,
  C_usage_monthly: `${formatBytes(estimate.C_usage_monthly)} (${estimate.C_usage_monthly} bytes)`,
  total: `${formatBytes(estimate.total)} (${estimate.total} bytes)`,
  cap: `${formatBytes(MONTHLY_TRAFFIC_CAP_BYTES)} (${MONTHLY_TRAFFIC_CAP_BYTES} bytes)`,
  withinCap: estimate.withinCap,
}, null, 2));

if (!estimate.withinCap) process.exitCode = 1;
