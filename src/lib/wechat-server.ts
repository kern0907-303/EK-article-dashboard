import "server-only";

import { getSupabaseEnv, supabaseHeaders } from "@/lib/publish-queue";
import { generateImageBuffer, publicImagePrefix, uploadPublicJpeg } from "@/lib/social-image-server";
import type { WechatBlock } from "@/lib/wechat-render";

export type WechatArticleStatus = "draft" | "sending" | "in_draft_box" | "failed" | "unknown";

export interface WechatArticle {
  id: string;
  topic: string;
  title: string;
  digest: string;
  body: WechatBlock[];
  cover_url: string | null;
  cover_prompt: string | null;
  planned_at: string | null;
  status: WechatArticleStatus;
  guard_result: unknown;
  draft_media_id: string | null;
  draft_sent_at: string | null;
  push_started_at: string | null;
  last_error: string | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

const tableMissing = "和频共振文章表尚未建立，请先执行 docs/sql/2026-12-16_wechat_articles.sql。";
const sendLocks = new Set<string>();

function cleanBody(value: unknown): WechatBlock[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((block): WechatBlock[] => {
    if (!block || typeof block !== "object" || typeof (block as { type?: unknown }).type !== "string") return [];
    const item = block as Record<string, unknown>;
    const type = item.type;
    if (type === "image") return [{ type, url: String(item.url || ""), alt: String(item.alt || ""), prompt: String(item.prompt || "") }];
    if (type === "p" || type === "h2" || type === "key" || type === "cta") return [{ type, text: String(item.text || "") }];
    return [];
  });
}

function normalizeRow(row: Record<string, unknown>): WechatArticle {
  return {
    id: String(row.id || ""), topic: String(row.topic || ""), title: String(row.title || ""), digest: String(row.digest || ""),
    body: cleanBody(row.body), cover_url: typeof row.cover_url === "string" ? row.cover_url : null,
    cover_prompt: typeof row.cover_prompt === "string" ? row.cover_prompt : null,
    planned_at: typeof row.planned_at === "string" ? row.planned_at : null,
    status: (row.status === "sending" || row.status === "in_draft_box" || row.status === "failed" || row.status === "unknown" ? row.status : "draft"),
    guard_result: row.guard_result ?? null, draft_media_id: typeof row.draft_media_id === "string" ? row.draft_media_id : null,
    draft_sent_at: typeof row.draft_sent_at === "string" ? row.draft_sent_at : null,
    push_started_at: typeof row.push_started_at === "string" ? row.push_started_at : null,
    last_error: typeof row.last_error === "string" ? row.last_error : null,
    archived: row.archived === true, created_at: String(row.created_at || ""), updated_at: String(row.updated_at || ""),
  };
}

async function db<T>(query: string, init?: RequestInit): Promise<T> {
  const env = getSupabaseEnv();
  if (!env) throw new Error("後台未設定 Supabase 連線資訊");
  const response = await fetch(`${env.url.replace(/\/$/, "")}/rest/v1/wechat_articles${query ? `?${query}` : ""}`, {
    ...init, headers: supabaseHeaders(env.key, { Prefer: "return=representation", ...(init?.headers as Record<string, string> || {}) }),
    signal: init?.signal || AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 404 || /relation .*wechat_articles|does not exist/i.test(detail)) throw new Error(tableMissing);
    throw new Error(`和频共振文章资料操作失败（${response.status}）`);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : []) as T;
}

export async function listWechatArticles(): Promise<WechatArticle[]> {
  const rows = await db<Record<string, unknown>[]>("archived=eq.false&order=updated_at.desc&limit=100&select=*");
  return Promise.all(rows.map((row) => markStaleSendingAsUnknown(normalizeRow(row))));
}

export async function getWechatArticle(id: string): Promise<WechatArticle | null> {
  const rows = await db<Record<string, unknown>[]>(`id=eq.${encodeURIComponent(id)}&archived=eq.false&limit=1&select=*`);
  return rows[0] ? markStaleSendingAsUnknown(normalizeRow(rows[0])) : null;
}

export async function createWechatArticle(topic: string): Promise<WechatArticle> {
  const rows = await db<Record<string, unknown>[]>("", { method: "POST", body: JSON.stringify({ topic, body: [], status: "draft" }) });
  if (!rows[0]) throw new Error("建立文章失敗：資料庫沒有回傳資料");
  return normalizeRow(rows[0]);
}

export async function updateWechatArticle(id: string, patch: Record<string, unknown>): Promise<WechatArticle | null> {
  const safe: Record<string, unknown> = {};
  for (const key of ["topic", "title", "digest", "body", "cover_url", "cover_prompt", "planned_at", "guard_result", "last_error", "status", "draft_media_id", "draft_sent_at", "push_started_at"]) {
    if (key in patch) safe[key] = patch[key];
  }
  safe.updated_at = new Date().toISOString();
  const rows = await db<Record<string, unknown>[]>(`id=eq.${encodeURIComponent(id)}&archived=eq.false`, { method: "PATCH", body: JSON.stringify(safe) });
  return rows[0] ? normalizeRow(rows[0]) : null;
}

export async function archiveWechatArticle(id: string): Promise<boolean> {
  const rows = await db<Record<string, unknown>[]>(`id=eq.${encodeURIComponent(id)}&archived=eq.false`, { method: "PATCH", body: JSON.stringify({ archived: true, updated_at: new Date().toISOString() }) });
  return rows.length > 0;
}

export async function claimWechatArticle(id: string): Promise<WechatArticle | null> {
  if (sendLocks.has(id)) return null;
  sendLocks.add(id);
  try {
    const rows = await db<Record<string, unknown>[]>(`id=eq.${encodeURIComponent(id)}&archived=eq.false&status=in.(draft,failed,in_draft_box)`, { method: "PATCH", body: JSON.stringify({ status: "sending", push_started_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }) });
    if (!rows[0]) { sendLocks.delete(id); return null; }
    return normalizeRow(rows[0]);
  } catch (error) {
    sendLocks.delete(id);
    throw error;
  }
}

export function releaseWechatArticleLock(id: string): void { sendLocks.delete(id); }

export async function markStaleSendingAsUnknown(article: WechatArticle): Promise<WechatArticle> {
  if (article.status !== "sending" || !article.push_started_at) return article;
  if (Date.now() - new Date(article.push_started_at).getTime() <= 10 * 60_000) return article;
  return (await updateWechatArticle(article.id, { status: "unknown", last_error: "结果不明，请先到草稿箱确认", push_started_at: null })) || { ...article, status: "unknown", last_error: "结果不明，请先到草稿箱确认" };
}

export async function downloadOwnedImage(url: string, maxBytes = 10 * 1024 * 1024): Promise<Buffer> {
  const prefix = publicImagePrefix();
  if (!prefix || !url.startsWith(prefix)) throw new Error("图片必须来自我方公开储存桶");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`读取图片失败（${response.status}）`);
  const type = response.headers.get("content-type") || "";
  if (!type.startsWith("image/")) throw new Error("图片格式不受支持");
  const length = Number(response.headers.get("content-length") || 0);
  if (length > maxBytes) throw new Error("图片超过 10MB 限制");
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > maxBytes) throw new Error("图片超过 10MB 限制");
  return data;
}

async function jpeg(input: Buffer, width: number, height: number, maxBytes?: number): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  let quality = 88;
  let output = await sharp(input).resize(width, height, { fit: "cover", position: "centre" }).jpeg({ quality, mozjpeg: true }).toBuffer();
  while (maxBytes && output.length >= maxBytes && quality > 60) {
    quality -= 4;
    output = await sharp(input).resize(width, height, { fit: "cover", position: "centre" }).jpeg({ quality, mozjpeg: true }).toBuffer();
  }
  if (maxBytes && output.length >= maxBytes) throw new Error("内文图片压缩后仍超过 950KB");
  return output;
}

export async function processWechatImage(input: Buffer, kind: "cover" | "body"): Promise<Buffer> {
  return jpeg(input, 1080, kind === "cover" ? 460 : 720, kind === "body" ? 950_000 : undefined);
}

export async function generateAndStoreWechatImage(kind: "cover" | "body", prompt: string): Promise<string> {
  const generated = await generateImageBuffer(prompt, "1536x1024");
  const output = await processWechatImage(generated.buffer, kind);
  return uploadPublicJpeg(output, "wechat");
}

export async function getWechatConfigStatus(): Promise<{ configured: boolean }> {
  return { configured: Boolean(process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET) };
}
