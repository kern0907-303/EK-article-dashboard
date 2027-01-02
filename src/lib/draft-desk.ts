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
  const label = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", weekday: "short" }).format(new Date(iso));
  const weekdays: Record<string, string> = { Sun:"日", Mon:"一", Tue:"二", Wed:"三", Thu:"四", Fri:"五", Sat:"六" };
  const match = label.match(/(\d+\/\d+).*?(\d{2}:\d{2})/);
  return match ? match[1] + "（" + weekdays[parts] + "）" + match[2] : label;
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
export type DeskExtraImage = { url: string; thumb: string };
export interface Draft {
  extra_images?: DeskExtraImage[];
  id: string; brand_id: string; status: "draft" | "rework" | "scheduled" | "archived"; content: string;
  openings: string[]; opening_index: number | null; opening_reference: string | null; source_note: string | null;
  image_scene: string | null; image_url: string | null; image_thumb_url: string | null;
  candidate_image_url: string | null; candidate_thumb_url: string | null; image_count: number;
  suggested_at: string | null; also_website: boolean; website_article_id: string | null;
  website_payload_hash: string | null; queue_id: string | null; rework_note: string | null; revision: number;
  first_sentence: string;
  threads_content: string | null; threads_at: string | null; also_threads: boolean; social_queue_id: string | null;
  threads_queue?: { id: string; status: string; scheduled_at: string; error: string | null; post_url: string | null; content: string } | null;
  queue?: { id: string; status: string; scheduled_at: string; error: string | null } | null;
}

export type DeskHit = { word: string; sentence: string; category: string; forceable: boolean; negated?: boolean; level?: string };
export function deskHitExplanation(hit: DeskHit) {
  const reasons: Record<string, string> = {
    "medical-claim": "涉及醫療效果宣稱",
    "hard-redline": "屬於品牌硬紅線",
    "commitment-exaggeration": "可能構成誇大承諾",
    "brand-language": "不符合品牌用語",
    "funnel-warning": "不符合目前受眾階段",
    "required-material": "仍有待補素材",
  };
  return reasons[hit.category] || "未符合品牌檢查";
}
export function mergeDeskImage(current: Draft, result: Draft): Draft {
  return { ...current, candidate_image_url: result.candidate_image_url,
    candidate_thumb_url: result.candidate_thumb_url, image_scene: result.image_scene,
    image_count: result.image_count, revision: Math.max(current.revision, result.revision) };
}

export type ScheduledCard = {
  suggested_at: string | null;
  publish_queue?: { status: string; scheduled_at: string } | null;
  threads_queue?: { status: string; scheduled_at: string } | null;
};
export function scheduledCards<T extends ScheduledCard>(rows: T[]): T[] {
  const active = (status?: string) => Boolean(status && ["pending","sending","failed"].includes(status));
  const visible = rows.filter(row => !row.publish_queue || active(row.publish_queue.status) || active(row.threads_queue?.status));
  const priority = (row: T) => !row.publish_queue || row.publish_queue.status === "failed" || row.threads_queue?.status === "failed" ? 0 : 1;
  const time = (row: T) => {
    const times = [row.publish_queue, row.threads_queue].filter(q => q && active(q.status))
      .map(q => Date.parse(q!.scheduled_at)).filter(Number.isFinite);
    const fallback = Date.parse(row.suggested_at || "");
    return times.length ? Math.min(...times) : Number.isFinite(fallback) ? fallback : Number.POSITIVE_INFINITY;
  };
  return visible.sort((a,b) => priority(a) - priority(b) || time(a) - time(b));
}
export function deskScheduleAction(draft: Pick<Draft, "status" | "queue">): "schedule" | "edit" {
  return draft.status === "scheduled" && draft.queue?.status === "pending" ? "edit" : "schedule";
}
export type DeskAction = { kind: string; extra: Record<string, unknown> };
export function continueDeskAction(action: DeskAction, content: string): DeskAction {
  return { ...action, extra: { ...action.extra, acceptNormalized: true, content } };
}

export function threadsDefaultTime(facebookAt: string | null) {
  const time = Date.parse(facebookAt || "");
  return Number.isFinite(time) ? new Date(time + 86400000).toISOString() : null;
}
export function followThreadsTime(previousFacebookAt: string | null, threadsAt: string | null, nextFacebookAt: string | null) {
  const previousDefault = threadsDefaultTime(previousFacebookAt);
  return !threadsAt || (previousDefault && Date.parse(threadsAt) === Date.parse(previousDefault))
    ? threadsDefaultTime(nextFacebookAt) : threadsAt;
}
export function threadsStatusLabel(queue: Draft["threads_queue"]) {
  if (!queue) return "未排";
  return ({ pending: "已排", sending: "發送中", sent: "已發出", failed: "沒有發出去", cancelled: "未排" } as Record<string,string>)[queue.status] || "未排";
}

export function isDeskPerformancePost(post: { brand: string; platform: string }) {
  return post.brand === "abl" && ["facebook", "threads"].includes(post.platform);
}

export function threadsPendingChange(draft: Pick<Draft, "threads_content" | "threads_at" | "also_threads" | "threads_queue">): "cancel" | "edit" | null {
  const queue = draft.threads_queue;
  if (queue?.status !== "pending") return null;
  if (!draft.also_threads) return "cancel";
  if (normalizeDraft(draft.threads_content || "") !== normalizeDraft(queue.content || "")) return "edit";
  if (draft.threads_at && Date.parse(draft.threads_at) !== Date.parse(queue.scheduled_at)) return "edit";
  return null;
}
