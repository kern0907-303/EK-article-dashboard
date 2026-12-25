#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildUsageMeterUrl,
  loadEnvFile,
  mergeRuntimeEnv,
  redactText,
  thresholdCrossings,
  taipeiDateString,
} from "./backup-lib.mjs";

const BACKUP_ROOT = "/Volumes/4T/backups/supabase";
const DEFAULT_ENV_FILE = process.env.SUPABASE_BACKUP_ENV_FILE || "/Volumes/4T/Frontend Dashboard/.env.local";
const METERS = [
  { id: "egress", envQuota: "SUPABASE_EGRESS_QUOTA_GB", defaultQuota: 5, label: "Egress" },
  { id: "logs_ingested", envQuota: "SUPABASE_LOGS_INGEST_QUOTA_GB", defaultQuota: 1, label: "Logs Ingest" },
];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--env-file") args.envFile = argv[++i];
    else if (argv[i] === "--backup-root") args.backupRoot = argv[++i];
    else if (argv[i] === "--no-telegram") args.noTelegram = true;
    else if (argv[i] === "--help") args.help = true;
    else throw new Error(`不認得的參數：${argv[i]}`);
  }
  return args;
}

export function billingCycleStartDay(env = {}) {
  const configured = Number(env.SUPABASE_BILLING_CYCLE_START_DAY || 25);
  if (!Number.isInteger(configured) || configured < 1 || configured > 28) {
    throw new Error("SUPABASE_BILLING_CYCLE_START_DAY 必須是 1 到 28 的整數");
  }
  return configured;
}

function currentMonthWindow(now = new Date(), cycleStartDay = 25) {
  const today = taipeiDateString(now);
  const [year, month, day] = today.split("-").map(Number);
  if (!Number.isInteger(cycleStartDay) || cycleStartDay < 1 || cycleStartDay > 28) throw new Error("計費週期起始日必須是 1 到 28 的整數");
  let startYear = year;
  let startMonth = month;
  if (day < cycleStartDay) {
    startMonth -= 1;
    if (startMonth === 0) {
      startMonth = 12;
      startYear -= 1;
    }
  }
  const start = new Date(`${startYear}-${String(startMonth).padStart(2, "0")}-${String(cycleStartDay).padStart(2, "0")}T00:00:00+08:00`);
  const cycleKey = taipeiDateString(start);
  return { startAt: start.toISOString(), endAt: now.toISOString(), cycleStartDay, cycleKey };
}

function quantityToGb(quantity, meter) {
  const unit = meter?.attributes?.unit;
  const displayDivisor = Number(meter?.attributes?.display_divisor);
  if (Number.isFinite(displayDivisor) && displayDivisor > 0) return Number(quantity) / displayDivisor;
  if (unit === "gigabyte") return Number(quantity);
  if (unit === "megabyte") return Number(quantity) / 1000;
  if (unit === "kilobyte") return Number(quantity) / 1_000_000;
  if (unit === "byte") return Number(quantity) / 1_000_000_000;
  return Number(quantity) / 1_000_000_000;
}

async function sendTelegram(env, text) {
  const token = env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID || env.ERICK_TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { sent: false, reason: "未設定 Telegram 用量通知設定" };
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!response.ok) throw new Error(`Telegram 通知失敗：HTTP ${response.status}`);
  return { sent: true };
}

export async function checkUsage({ env, now = new Date(), fetchImpl = fetch, backupRoot = BACKUP_ROOT, notify = sendTelegram } = {}) {
  const orgSlug = env?.SUPABASE_ORG_SLUG;
  const token = env?.SUPABASE_MANAGEMENT_API_TOKEN;
  if (!token) {
    return {
      status: "disabled",
      message: "用量提醒未啟用",
      reason: "未設定 SUPABASE_MANAGEMENT_API_TOKEN；本次正常結束，不發 Telegram、不算失敗。",
      alternative: "先在 Supabase Dashboard 的 Usage 頁查看 Egress／Logs Ingest，或由 Erick 提供具 organizations:read、analytics_usage_read 權限的 PAT。",
    };
  }
  if (!orgSlug) throw new Error("已設定 SUPABASE_MANAGEMENT_API_TOKEN，但缺少 SUPABASE_ORG_SLUG");
  const window = currentMonthWindow(now, billingCycleStartDay(env));
  const alerts = [];
  const meters = [];
  for (const meter of METERS) {
    const url = buildUsageMeterUrl({ orgSlug, meter: meter.id, startAt: window.startAt, endAt: window.endAt, projectRef: env.SUPABASE_PROJECT_REF });
    const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
    if (!response.ok) throw new Error(`讀取 ${meter.label} 用量失敗：HTTP ${response.status}`);
    const payload = await response.json();
    const attributes = payload?.data?.attributes || {};
    const catalogMeter = { attributes: { unit: "byte", display_divisor: 1_000_000_000 } };
    const quantity = Number(attributes?.summary?.quantity ?? 0);
    const gb = quantityToGb(quantity, catalogMeter);
    const quota = Number(env[meter.envQuota] || meter.defaultQuota);
    const crossed = thresholdCrossings(gb, quota);
    meters.push({ meter: meter.id, quantity, gb, quotaGb: quota, crossed, source: url.replace(/\?.*$/, "") });
    for (const threshold of crossed) alerts.push({ meter: meter.id, threshold, gb, quotaGb: quota });
  }
  const statePath = path.join(backupRoot, "usage-alert-state.json");
  let state = {};
  try { state = JSON.parse(await fs.readFile(statePath, "utf8")); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  const cycle = window.cycleKey;
  const sent = [];
  for (const alert of alerts) {
    const key = `${cycle}:${alert.meter}:${alert.threshold}`;
    if (state[key]) continue;
    const text = `Supabase 用量提醒\n${alert.meter} 已達 ${alert.threshold}%（${alert.gb.toFixed(3)} / ${alert.quotaGb} GB）`;
    const delivery = await notify(env, text);
    if (delivery.sent) state[key] = { at: new Date().toISOString(), sent: true };
    sent.push({ ...alert, delivery });
  }
  await fs.mkdir(backupRoot, { recursive: true });
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return { status: "ok", window, meters, alerts: sent };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return console.log("每日 Supabase Management API 用量提醒");
  const env = mergeRuntimeEnv(await loadEnvFile(args.envFile || DEFAULT_ENV_FILE));
  try {
    const result = await checkUsage({ env, backupRoot: args.backupRoot || BACKUP_ROOT, notify: args.noTelegram ? async () => ({ sent: false, reason: "測試或明確停用" }) : sendTelegram });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`Supabase 用量查詢失敗：${redactText(error.message)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

export { currentMonthWindow, quantityToGb };
