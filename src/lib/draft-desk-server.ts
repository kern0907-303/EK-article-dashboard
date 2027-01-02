import { getSupabaseEnv, supabaseHeaders } from "@/lib/publish-queue";
import { inspectForPublish } from "@/lib/brand-guardrail";
import { enforceCopyRules, gateMessage } from "@/lib/quality-gate";
import { stripDashes, stripDiagramBlocks } from "@/lib/plain-text";
import { createHash } from "node:crypto";
import { DRAFT_CONFLICT, QUEUE_BUSY, UNKNOWN_RESULT, websiteParts, type Draft, type DeskExtraImage } from "@/lib/draft-desk";
import { withCoverImage } from "@/lib/article-image.mjs";
import { publicImagePrefix } from "@/lib/social-image-server";

export const uuid = (id: unknown): id is string => typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export class DeskError extends Error {
  constructor(message: string, public status = 400, public details: Record<string, unknown> = {}) { super(message); }
}
export async function db(path: string, method = "GET", body?: unknown, prefer?: string) {
  const env = getSupabaseEnv();
  if (!env) throw new DeskError("後台沒有設定資料庫連線", 503);
  const res = await fetch(env.url + "/rest/v1/" + path, {
    method, headers: supabaseHeaders(env.key, prefer ? { Prefer: prefer } : {}),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = String(err.message || "");
    if (msg.includes("revision_conflict")) throw new DeskError(DRAFT_CONFLICT, 409);
    if (msg.includes("threads_unknown_result")) throw new DeskError("Threads 發送結果不明，請先到 Threads 確認", 409, { platform: "threads", canConfirmThreadsUnknown: true });
    if (msg.includes("invalid_threads_schedule")) throw new DeskError("Threads 時間需在現在 5 分鐘後到 30 天內，且晚於臉書", 400, { platform: "threads" });
    if (msg.includes("invalid_threads")) throw new DeskError("Threads 短版格式不正確", 422, { platform: "threads" });
    if (msg.includes("unknown_result")) throw new DeskError(UNKNOWN_RESULT, 409);
    if (/queue_busy|queue_missing/.test(msg)) throw new DeskError(QUEUE_BUSY, 409);
    if (msg.includes("invalid_schedule")) throw new DeskError("請檢查圖片與排程時間", 400);
    throw new DeskError("資料庫操作失敗（" + res.status + "）", 502);
  }
  if (method === "HEAD") return res.headers.get("content-range");
  return res.status === 204 ? null : res.json();
}
export async function getDraft(id: string): Promise<Draft> {
  if (!uuid(id)) throw new DeskError("稿件編號不正確");
  const rows = await db("post_drafts?id=eq." + id + "&select=*") as Draft[];
  if (!rows?.[0] || rows[0].brand_id !== "abl") throw new DeskError("找不到這篇稿件", 404);
  const d = rows[0];
  if (d.queue_id) {
    const q = await db("publish_queue?id=eq." + d.queue_id + "&select=id,status,scheduled_at,error") as Draft["queue"][];
    d.queue = q[0] || null;
  }
  if (d.social_queue_id) {
    const rows = await db("social_publish_queue?id=eq." + d.social_queue_id +
      "&platform=eq.threads&brand=eq.abl&article_id=eq.manual-abl-dialogue-" + id +
      "&select=id,status,scheduled_at,error,post_url,content") as NonNullable<Draft["threads_queue"]>[];
    d.threads_queue = rows[0] || null;
  }
  return d;
}
export async function patchDraft(id: string, revision: number, changes: Record<string, unknown>, onlyEditable = true) {
  if (!uuid(id) || !Number.isSafeInteger(revision)) throw new DeskError("稿件版本不正確");
  const rows = await db("post_drafts?id=eq." + id + "&brand_id=eq.abl&revision=eq." + revision +
    (onlyEditable ? "&status=in.(draft,rework)" : "") + "&select=*", "PATCH", changes, "return=representation") as Draft[];
  if (!rows?.length) throw new DeskError(DRAFT_CONFLICT, 409);
  return rows[0];
}
export function allowedImage(url: unknown): url is string {
  const prefix = publicImagePrefix();
  return typeof url === "string" && Boolean(prefix && url.startsWith(prefix) && !/[?#\\]/.test(url) &&
    !url.slice(prefix.length).includes(".."));
}
export function validateExtraImages(value: unknown): DeskExtraImage[] {
  if (!Array.isArray(value) || value.length > 3 || value.some(item =>
    !item || typeof item !== "object" || !allowedImage(item.url) || !allowedImage(item.thumb) ||
    !item.url.startsWith("https://") || !item.thumb.startsWith("https://")))
    throw new DeskError("說明圖最多三張，且必須使用自己的 HTTPS 圖片網址");
  return value.map(({ url, thumb }) => ({ url, thumb }));
}
export function validateCopy(raw: string, force: boolean) {
  const result = enforceCopyRules(stripDashes(stripDiagramBlocks(raw)), "facebook");
  if (result.blockers.length) throw new DeskError(gateMessage(result.blockers), 422, { blockers: result.blockers, canForce: false });
  const gate = inspectForPublish(result.text, "abl");
  if (!gate.passed && (!force || !gate.canForce)) throw new DeskError("品牌紅線檢查未通過", 422, {
    canForce: gate.canForce, hits: gate.hits, context: gate.context, suggestion: gate.suggestion,
  });
  return result.text;
}
export function websitePayload(content: string, image: string, force = false) {
  const p = websiteParts(content);
  if (!p.title || !p.content) throw new DeskError("官網缺少標題或內文");
  const gate = inspectForPublish(p.content, "abl");
  if (!gate.passed && (!force || !gate.canForce)) throw new DeskError("官網品牌檢查未通過", 422, { hits: gate.hits, canForce: gate.canForce, suggestion: gate.suggestion });
  if (!allowedImage(image)) throw new DeskError("配圖必須來自自己的圖片儲存桶");
  const body = withCoverImage(p.content, image);
  const hash = createHash("sha256").update(JSON.stringify([p.title, body])).digest("hex");
  return { title: p.title, content: body, hash };
}
export function deskError(e: unknown) {
  if (e instanceof DeskError) return Response.json({ error: e.message, ...e.details }, { status: e.status });
  return Response.json({ error: "操作失敗，請稍後重試" }, { status: 500 });
}

export function validateThreadsCopy(raw: string, force: boolean) {
  const length = Array.from(raw).length;
  if (length > 480) throw new DeskError("Threads 短版目前 " + length + " 字，最多 480 字", 422);
  if (!raw.trim()) throw new DeskError("Threads 短版不能空白", 422);
  if (/【首則留言】|https?:\/\/|www\.|[a-z0-9_-]+\.[a-z]{2,}(?:[\/:?#]|\s|$)/i.test(raw))
    throw new DeskError("Threads 短版不可包含首則留言或網址", 422);
  const result = enforceCopyRules(stripDashes(stripDiagramBlocks(raw)), "threads");
  if (result.blockers.length) throw new DeskError("Threads 短版 · " + gateMessage(result.blockers), 422, { canForce: false, platform: "threads" });
  const gate = inspectForPublish(result.text, "abl");
  if (!gate.passed && (!force || !gate.canForce)) throw new DeskError("Threads 短版品牌紅線檢查未通過", 422, {
    canForce: gate.canForce, hits: gate.hits, context: gate.context, suggestion: gate.suggestion, platform: "threads",
  });
  if (Array.from(result.text).length > 480) throw new DeskError("Threads 短版目前 " + Array.from(result.text).length + " 字，最多 480 字", 422);
  return result.text;
}
