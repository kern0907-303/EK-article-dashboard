export const DRAFT_CONFLICT = "這篇剛才在別處改過，重新整理後再改";
export const QUEUE_BUSY = "這篇已經開始發送，來不及改";
export const UNKNOWN_RESULT = "發送結果不明，請先到粉專確認";
export const normalizeDraft = (s: string) => s.replace(/\r\n?/g, "\n").trim();
export const firstParagraph = (s: string) => normalizeDraft(s).split(/\n[ \t]*\n/)[0];
export function replaceOpening(content: string, opening: string) {
  const normalized = normalizeDraft(content);
  const first = firstParagraph(normalized);
  return opening.trim() + normalized.slice(first.length);
}
export function firstSentence(content: string) {
  return (normalizeDraft(content).replace(/^[#*\s]+/, "").match(/^[^。！？!?\n]*[。！？!?]?[」』”’）]*/u)?.[0] || "").replace(/[#*]/g, "").slice(0, 60);
}
export function websiteParts(content: string) {
  const body = normalizeDraft(content).split(/^\s*【首則留言】\s*$/m)[0].trim();
  return { title: firstSentence(body), content: body };
}
export function queueCopy(content: string, articleId: string | null) {
  if (!articleId || /^\s*【首則留言】\s*$/m.test(content)) return content;
  return content.trimEnd() + "\n\n【首則留言】\n👉 閱讀完整文章：\nhttps://erickfirm.com/insights/" +
    articleId + "?source=fb-abl-" + articleId + "&utm_source=facebook";
}
export function safeReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020]/.test(value)) return "/";
  try {
    const decoded = decodeURIComponent(value);
    if (decoded.startsWith("//") || /[\\\u0000-\u0020]/.test(decoded)) return "/";
    const url = new URL(value, "https://internal.invalid");
    if (url.origin !== "https://internal.invalid" || url.pathname === "/login" || url.pathname.startsWith("/api/")) return "/";
    return url.pathname + url.search + url.hash;
  } catch { return "/"; }
}
export function taipeiLabel(iso: string) {
  return new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
export function taipeiInput(iso: string | null) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "";
  return new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 16);
}
export function inputToIso(value: string) {
  const date = new Date(value + ":00+08:00");
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
export function classifyDialogue(queueId: string, articleId: string | null, linked: Set<string>) {
  return linked.has(queueId) || Boolean(articleId?.startsWith("manual-abl-dialogue-"));
}
export function median(values: (number | null)[]) {
  const a = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((x,y) => x-y);
  return a.length ? (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2 : null;
}
export interface Draft {
  id: string; brand_id: string; status: "draft" | "rework" | "scheduled" | "archived"; content: string;
  openings: string[]; opening_index: number | null; opening_reference: string | null; source_note: string | null;
  image_scene: string | null; image_url: string | null; image_thumb_url: string | null;
  candidate_image_url: string | null; candidate_thumb_url: string | null; image_count: number;
  suggested_at: string | null; also_website: boolean; website_article_id: string | null;
  website_payload_hash: string | null; queue_id: string | null; rework_note: string | null; revision: number;
  first_sentence: string;
  queue?: { id: string; status: string; scheduled_at: string; error: string | null } | null;
}
