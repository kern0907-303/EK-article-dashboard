import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const BACKUP_ROOT = "/Volumes/4T/backups/supabase";
export const IMAGE_BUCKET = "social-images";
export const MONTHLY_TRAFFIC_CAP_BYTES = 500_000_000;
export const DEFAULT_TAIPEI_TIME_ZONE = "Asia/Taipei";
export const EXCLUDED_TABLE_DATA = Object.freeze([
  "public.knowledge_notes",
  "public.knowledge_import_batches",
]);

const SECRET_KEY_RE = /(key|token|secret|password|database_url|connection|authorization)/i;

export function taipeiDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TAIPEI_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function isTaipeiMonthFirstDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TAIPEI_TIME_ZONE,
    day: "numeric",
  }).formatToParts(date);
  return Number(parts.find((part) => part.type === "day")?.value) === 1;
}

export function parseEnvFile(text) {
  const env = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

export async function loadEnvFile(filePath) {
  try {
    return parseEnvFile(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

export function mergeRuntimeEnv(fileEnv, runtimeEnv = process.env) {
  return { ...fileEnv, ...runtimeEnv };
}

export function redactText(value) {
  let text = String(value ?? "");
  text = text.replace(/(postgres(?:ql)?:\/\/)([^\s@]+)@/gi, "$1[redacted]@");
  text = text.replace(/(https?:\/\/[^\s/]+\/[^\s?]*)([?&](?:apikey|api_key|token|key|secret)=[^\s&]+)/gi, "$1[redacted]");
  text = text.replace(/\b(?:eyJ[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]+)\b/g, "[redacted]");
  return text.slice(0, 1000);
}

export function redactEnvForLog(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !SECRET_KEY_RE.test(key)));
}

export function resolveConnectionString(env) {
  const keys = ["SUPABASE_DB_URL", "DATABASE_URL", "SUPABASE_DB_CONNECTION_STRING", "POSTGRES_URL"];
  for (const key of keys) if (env[key]) return { key, value: env[key] };
  return null;
}

export function resolveSupabaseUrl(env) {
  return env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || null;
}

export function pgDumpArgs(connectionString, outputFile) {
  return [
    "--dbname", connectionString,
    "--schema=public",
    "--format=custom",
    "--compress=0",
    ...EXCLUDED_TABLE_DATA.map((table) => `--exclude-table-data=${table}`),
    "--no-owner",
    "--no-acl",
    "--file", outputFile,
  ];
}

export function psqlArgs(connectionString, sql) {
  return ["--dbname", connectionString, "--no-psqlrc", "--tuples-only", "--no-align", "--command", sql];
}

export function md5File(buffer) {
  return crypto.createHash("md5").update(buffer).digest("hex");
}

export async function md5FilePath(filePath) {
  const hash = crypto.createHash("md5");
  const file = await fs.open(filePath, "r");
  try {
    for await (const chunk of file.readableWebStream()) hash.update(Buffer.from(chunk));
  } finally {
    await file.close();
  }
  return hash.digest("hex");
}

export async function fileSize(filePath) {
  return (await fs.stat(filePath)).size;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "未知";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function monthlyTrafficEstimate({
  databaseRawBytes = 14_000_000,
  databaseRuns = 10,
  imageBytesThisCycle = 0,
  usageResponseBytes = 50_000,
  usageCallsPerDay = 2,
  daysPerMonth = 30,
} = {}) {
  const databasePerRun = Math.ceil(databaseRawBytes);
  const a = databasePerRun * databaseRuns;
  const b = imageBytesThisCycle;
  const c = usageResponseBytes * usageCallsPerDay * daysPerMonth;
  return {
    A_database_per_run: databasePerRun,
    A_database_monthly: a,
    B_images_monthly: b,
    C_usage_monthly: c,
    total: a + b + c,
    cap: MONTHLY_TRAFFIC_CAP_BYTES,
    withinCap: a + b + c < MONTHLY_TRAFFIC_CAP_BYTES,
  };
}

export function formatTrafficEstimate(estimate) {
  return Object.fromEntries(Object.entries(estimate).map(([key, value]) => (
    [key, typeof value === "number" && key !== "cap" && key !== "total" ? value : value]
  )));
}

export function normalizeStorageObject(row) {
  const metadata = row?.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const rawSize = metadata.size ?? metadata.contentLength ?? row?.size ?? 0;
  const size = Number(rawSize);
  return {
    bucket_id: row?.bucket_id || IMAGE_BUCKET,
    name: String(row?.name || ""),
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    etag: row?.etag || metadata.etag || null,
  };
}

export function storageObjectKey(row) {
  const object = normalizeStorageObject(row);
  return `${object.bucket_id}/${object.name}`;
}

export function diffStorageObjects(remoteRows, localManifest = {}) {
  const local = localManifest?.objects && typeof localManifest.objects === "object" ? localManifest.objects : localManifest;
  return remoteRows.map(normalizeStorageObject).filter((row) => {
    const key = storageObjectKey(row);
    const previous = local?.[key];
    return !previous;
  });
}

export function retentionCandidates(entries, nowDate = new Date(), keepDays = 30) {
  const today = new Date(`${taipeiDateString(nowDate)}T00:00:00+08:00`);
  const cutoff = today.getTime() - keepDays * 24 * 60 * 60 * 1000;
  return entries.filter((entry) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry)) return false;
    const time = new Date(`${entry}T00:00:00+08:00`).getTime();
    return Number.isFinite(time) && time < cutoff;
  }).sort();
}

export function buildUsageMeterUrl({ orgSlug, meter, startAt, endAt, projectRef }) {
  const url = new URL(`https://api.supabase.com/v2/organizations/${encodeURIComponent(orgSlug)}/usage/meters/${encodeURIComponent(meter)}`);
  url.searchParams.set("start_at", startAt);
  url.searchParams.set("end_at", endAt);
  if (projectRef) url.searchParams.set("project_refs", projectRef);
  return url.toString();
}

export function thresholdCrossings(quantity, quota) {
  if (!Number.isFinite(quantity) || !Number.isFinite(quota) || quota <= 0) return [];
  const ratio = quantity / quota;
  return [70, 90].filter((threshold) => ratio * 100 >= threshold);
}

export function backupArchiveName(dateString) {
  return `supabase-public-${dateString}.tar.gz`;
}

export function safeJoin(root, relativePath) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(root, relativePath);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("路徑超出備份根目錄");
  }
  return resolved;
}
