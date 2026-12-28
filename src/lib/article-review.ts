import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";
import { completeText } from "@/lib/social-image-server";
import type { MovieCard } from "@/data/skills/movie-cards";
import { movieCardDirective } from "@/data/skills/movie-cards";

export type ArticleReviewStatus = "成功" | "失敗" | "無效";

export interface ArticleReviewChange {
  original: string;
  reason: string;
  revised: string;
}
export interface ArticleReviewRecord {
  original_text: string;
  review_changes: ArticleReviewChange[];
  review_needs_confirm: string[];
  review_status: ArticleReviewStatus;
}

export interface ArticleReviewResult extends ArticleReviewRecord {
  final: string;
  failure_reason?: string;
}

export interface ReviewArticleInput {
  brand: string;
  platform: string;
  article: string;
  movieCard?: MovieCard | null;
}

type ReviewModel = (system: string, user: string) => Promise<string>;
const REVIEW_TIMEOUT_MS = 90_000;

let promptCache: string | null = null;

/** 只從版本庫裡的提示詞檔讀取，避免執行環境與程式碼各維護一份規則。 */
export function readArticleReviewPrompt(): string {
  if (promptCache) return promptCache;
  const file = path.join(process.cwd(), "src/data/skills/article-review-prompt.md");
  promptCache = readFileSync(file, "utf8");
  return promptCache;
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已遮蔽]")
    .replace(/AIzaSy[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
    .replace(/Bearer\s+\S+/giu, "Bearer [已遮蔽]")
    .replace(/[\r\n\t]+/gu, " ")
    .slice(0, 240);
}

function parseReviewJson(raw: string): { final: string; changes: ArticleReviewChange[]; needs_confirm: string[] } {
  const text = String(raw || "").trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("審稿回覆不是 JSON 物件");
  const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  if (typeof parsed.final !== "string" || !parsed.final.trim()) throw new Error("審稿回覆缺少 final");
  const changes = Array.isArray(parsed.changes) ? parsed.changes.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const value = item as Record<string, unknown>;
    if (typeof value.original !== "string" || typeof value.reason !== "string" || typeof value.revised !== "string") return [];
    return [{ original: value.original, reason: value.reason, revised: value.revised }];
  }) : [];
  const needsConfirm = Array.isArray(parsed.needs_confirm)
    ? parsed.needs_confirm.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  return { final: parsed.final, changes, needs_confirm: needsConfirm };
}

function unique(items: string[]): string[] {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

function replaceDashes(text: string): { text: string; changed: boolean } {
  const next = text.replace(/——|──|[—─–]/gu, "，");
  return { text: next, changed: next !== text };
}

function removeSocialMarkdown(text: string): { text: string; changed: boolean } {
  const next = text.replace(/\*\*/gu, "").replace(/^\s*#{1,6}\s*/gmu, "");
  return { text: next, changed: next !== text };
}

function removeReminderMarkers(text: string): { text: string; markers: string[] } {
  const patterns = [
    /〔[^〕\n]*需查證[^〕\n]*〕/gu,
    /（[^）\n]*需作者補充[^）\n]*）/gu,
    /\([^\)\n]*需作者補充[^\)\n]*\)/gu,
    /【[^】\n]*需補[^】\n]*】/gu,
    /（故事情境為示意）/gu,
    /\(故事情境為示意\)/gu,
  ];
  const markers: string[] = [];
  let next = text;
  for (const pattern of patterns) {
    next = next.replace(pattern, (match) => {
      markers.push(match);
      return "";
    });
  }
  // 未被括號包住時也不能留在正文，但把短語本身放進待確認欄即可。
  next = next.replace(/故事情境為示意/gu, (match) => {
    markers.push(match);
    return "";
  });
  return { text: next.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim(), markers: unique(markers) };
}

function protectedTokens(text: string): string[] {
  const source = String(text || "");
  const patterns = [
    /(?:NT\s*[＄$]|[＄$])\s*[\d,]+(?:\s*元)?/giu,
    /\b[\d,]+\s*元/gu,
    /\b\d{4}[年\/-]\d{1,2}[月\/-]\d{1,2}日?/gu,
    /\b\d{1,2}月\d{1,2}日/gu,
    /https?:\/\/[^\s)）】」』，。！？、—–─]+/giu,
    /平衡空間|艾伯林量子調頻|初八企業顧問|Erick(?:\s*個人品牌)?|NAS|ABL|I8/giu,
  ];
  return patterns.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[0]));
}

function missingProtectedTokens(original: string, final: string): string[] {
  const remaining = new Map<string, number>();
  for (const token of protectedTokens(original)) {
    const key = token.toLocaleLowerCase();
    remaining.set(key, (remaining.get(key) || 0) + 1);
  }
  for (const token of protectedTokens(final)) {
    const key = token.toLocaleLowerCase();
    const count = remaining.get(key) || 0;
    if (count > 1) remaining.set(key, count - 1);
    else remaining.delete(key);
  }
  return [...remaining.keys()];
}

/** 不依賴模型的最後一道格式與事實保護。 */
export function sanitizeArticleReview(
  input: ReviewArticleInput,
  model: { final: string; changes: ArticleReviewChange[]; needs_confirm: string[] },
): ArticleReviewResult {
  const original = String(input.article || "");
  let final = model.final;
  const changes = [...model.changes];
  const needsConfirm = [...model.needs_confirm];
  if (final !== original && changes.length === 0) {
    changes.push({ original, reason: "去 AI 味審稿模型調整文字。", revised: final });
  }

  const dash = replaceDashes(final);
  if (dash.changed) {
    changes.push({ original: final, reason: "艾瑞克規則禁止破折號。", revised: dash.text });
    final = dash.text;
  }
  if (["facebook", "threads", "instagram", "line"].includes(input.platform)) {
    const markdown = removeSocialMarkdown(final);
    if (markdown.changed) {
      changes.push({ original: final, reason: "社群平台使用純文字，不保留 Markdown 符號。", revised: markdown.text });
      final = markdown.text;
    }
  }
  const reminders = removeReminderMarkers(final);
  if (reminders.markers.length) {
    changes.push({ original: reminders.markers.join("、"), reason: "編輯提醒不放在正文。", revised: "" });
    needsConfirm.push(...reminders.markers.map((marker) => `正文移出的提醒：${marker}`));
    final = reminders.text;
  }

  const missing = missingProtectedTokens(original, final);
  if (missing.length) {
    const reason = `定稿缺少原文的重要資訊：${missing.join("、")}`;
    return {
      original_text: original,
      final: original,
      review_changes: [...changes, { original: final, reason, revised: original }],
      review_needs_confirm: unique([...needsConfirm, reason]),
      review_status: "無效",
    };
  }
  return {
    original_text: original,
    final,
    review_changes: changes,
    review_needs_confirm: unique(needsConfirm),
    review_status: "成功",
  };
}

/** 生成後審稿。模型格式錯誤只重試一次，仍失敗就原文繼續，不阻塞產線。 */
export async function reviewArticle(
  input: ReviewArticleInput,
  model: ReviewModel = (system, user) => completeText(system, user, 6000),
): Promise<ArticleReviewResult> {
  const original = String(input.article || "");
  const user = JSON.stringify(input);
  let lastError = "審稿模型沒有回傳可解析結果";
  const deadline = Date.now() + REVIEW_TIMEOUT_MS;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError = "去 AI 味審稿逾時，已保留原文";
      break;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("去 AI 味審稿逾時")), remaining);
      });
      const system = input.movieCard
        ? `${readArticleReviewPrompt()}\n\n【選定電影資料卡】\n${movieCardDirective(input.movieCard)}\n以上是查證過的來源，不要刪、不要標需查證，也不要補卡片以外的情節。`
        : readArticleReviewPrompt();
      const raw = await Promise.race([
        model(system, user + (attempt ? "\n\n請只輸出合法 JSON 物件。" : "")),
        timeout,
      ]);
      return sanitizeArticleReview(input, parseReviewJson(raw));
    } catch (error) {
      lastError = safeError(error);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return {
    original_text: original,
    final: original,
    review_changes: [],
    review_needs_confirm: [],
    review_status: "失敗",
    failure_reason: lastError,
  };
}
