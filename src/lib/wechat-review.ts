import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";
import { completeJson, type JsonCompletionSchema, type JsonCompletionTimeouts } from "@/lib/social-image-server";
import { checkWechatGuard } from "@/lib/wechat-guard";
import { publicImagePrefix } from "@/lib/social-image-server";
import { renderWechatHtml, type WechatBlock } from "@/lib/wechat-render";

export type WechatReviewChange = { original: string; revised: string; reason: string };
export type WechatReviewResult = {
  original_body: WechatBlock[];
  body: WechatBlock[];
  review_changes: WechatReviewChange[];
  review_status: "成功" | "失敗" | "無效";
  failure_reason?: string;
};

type ReviewPayload = { blocks: WechatBlock[]; changes?: WechatReviewChange[] };
type Complete = (system: string, user: string, schema: JsonCompletionSchema, maxTokens?: number, timeoutMs?: number | JsonCompletionTimeouts) => Promise<unknown>;

export const WECHAT_REVIEW_TIMEOUTS: JsonCompletionTimeouts = { anthropic: 100_000, openai: 40_000, gemini: 40_000, total: 110_000 };

let promptCache: string | null = null;
export function readWechatReviewPrompt(): string {
  if (!promptCache) promptCache = readFileSync(path.join(process.cwd(), "src/data/skills/wechat-review-prompt.md"), "utf8");
  return promptCache;
}

export const WECHAT_REVIEW_SCHEMA: JsonCompletionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    blocks: { type: "array", items: { type: "object", additionalProperties: false, properties: { type: { type: "string", enum: ["p", "h2", "key", "image", "cta"] }, text: { type: "string" }, url: { type: "string" }, alt: { type: "string" }, prompt: { type: "string" } }, required: ["type", "text", "url", "alt", "prompt"] } },
    changes: { type: "array", items: { type: "object", additionalProperties: false, properties: { original: { type: "string" }, revised: { type: "string" }, reason: { type: "string" } }, required: ["original", "revised", "reason"] } },
  },
  required: ["blocks", "changes"],
};

function asBlocks(value: unknown): WechatBlock[] {
  if (typeof value === "string") {
    const start = value.indexOf("[");
    const end = value.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try { return asBlocks(JSON.parse(value.slice(start, end + 1)) as unknown); } catch { /* 交給下方統一錯誤 */ }
    }
  }
  if (!Array.isArray(value)) throw new Error("審稿回傳缺少 blocks");
  return value.map((item) => {
    if (!item || typeof item !== "object") throw new Error("審稿區塊格式無效");
    const row = item as Record<string, unknown>;
    if (row.type === "image") return { type: "image", url: String(row.url || ""), alt: String(row.alt || ""), prompt: String(row.prompt || "") };
    if (row.type === "p" || row.type === "h2" || row.type === "key" || row.type === "cta") {
      if (typeof row.text !== "string") throw new Error("審稿文字區塊缺少 text");
      return { type: row.type, text: row.text } as WechatBlock;
    }
    throw new Error("審稿回傳未知區塊类型");
  });
}

WECHAT_REVIEW_SCHEMA.validate = (value) => {
  if (!value || typeof value !== "object") throw new Error("審稿回傳不是 JSON 物件");
  const row = value as Record<string, unknown>;
  asBlocks(row.blocks);
  if (!Array.isArray(row.changes)) throw new Error("審稿回傳缺少 changes");
};

function validateBlocks(original: WechatBlock[], next: WechatBlock[]): void {
  if (original.length !== next.length) throw new Error("審稿改變了區塊數量");
  original.forEach((block, index) => {
    const candidate = next[index];
    if (candidate.type !== block.type) throw new Error("審稿改變了區塊順序或类型");
    if (block.type === "image" && (candidate.type !== "image" || candidate.url !== block.url || candidate.alt !== block.alt || candidate.prompt !== block.prompt)) throw new Error("審稿改變了圖片區塊");
  });
}

function validateProtectedFacts(original: WechatBlock[], next: WechatBlock[]): void {
  const source = original.filter((block) => block.type !== "image").map((block) => block.text).join("\n");
  const candidate = next.filter((block) => block.type !== "image").map((block) => block.text).join("\n");
  const protectedTokens = [
    ...source.matchAll(/\d{4}\s*年/gu),
    ...source.matchAll(/个人分析报告/gu),
    ...source.matchAll(/使用信息场分析设备，其作用机制尚未得到科学证实/gu),
  ].map((match) => match[0]);
  for (const token of protectedTokens) if (!candidate.includes(token)) throw new Error(`審稿改動了受保護內容：${token}`);
}

function changesFrom(original: WechatBlock[], next: WechatBlock[], declared: unknown): WechatReviewChange[] {
  const provided = Array.isArray(declared) ? declared.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    return typeof row.original === "string" && typeof row.revised === "string" && typeof row.reason === "string" ? [{ original: row.original, revised: row.revised, reason: row.reason }] : [];
  }).slice(0, 10) : [];
  const changes = [...provided];
  original.forEach((block, index) => {
    const candidate = next[index];
    if (block.type !== "image" && candidate.type !== "image" && block.text !== candidate.text && !changes.some((item) => item.original === block.text && item.revised === candidate.text)) changes.push({ original: block.text, revised: candidate.text, reason: "去除 AI 痕跡" });
  });
  return changes;
}

function bodyTextLength(body: WechatBlock[]): number {
  return body.filter((block) => block.type !== "image").reduce((total, block) => total + block.text.length, 0);
}

function guardFor(title: string, digest: string, body: WechatBlock[]) {
  const prefix = publicImagePrefix() || "https://review.invalid/";
  const filled = body.map((block, index) => block.type === "image" && !block.url ? { ...block, url: `${prefix}review-${index}.jpg` } : block);
  return checkWechatGuard({ title, digest, body: filled, coverUrl: `${prefix}cover.jpg` }, renderWechatHtml(filled), { publicImagePrefix: prefix });
}

function hasNewGuardHit(title: string, digest: string, original: WechatBlock[], next: WechatBlock[]): boolean {
  const prefix = publicImagePrefix() || "https://review.invalid/";
  const fillImages = (blocks: WechatBlock[]) => blocks.map((block, index) => block.type === "image" && !block.url ? { ...block, url: `${prefix}review-${index}.jpg` } : block);
  const check = (body: WechatBlock[]) => checkWechatGuard({ title, digest, body: fillImages(body), coverUrl: `${prefix}cover.jpg` }, renderWechatHtml(fillImages(body)), { publicImagePrefix: prefix });
  const oldHits = new Set(check(original).blockers.map((hit) => `${hit.field}|${hit.word}|${hit.sentence}`));
  return check(next).blockers.some((hit) => !oldHits.has(`${hit.field}|${hit.word}|${hit.sentence}`));
}

export async function reviewWechatBlocks(input: { title: string; digest: string; body: WechatBlock[] }, complete: Complete = completeJson as Complete): Promise<WechatReviewResult> {
  const original = input.body.map((block) => ({ ...block })) as WechatBlock[];
  try {
    const originalGuard = guardFor(input.title, input.digest, original);
    const guardHits = originalGuard.blockers.filter((hit) => hit.field !== "format");
    const guardInstruction = guardHits.length
      ? `\n以下句子含禁用词，必须改写，换成生活化说法，意思不变：\n${guardHits.map((hit) => `- 「${hit.word}」：${hit.sentence}`).join("\n")}`
      : "";
    const result = await complete(readWechatReviewPrompt(), JSON.stringify({ title: input.title, digest: input.digest, blocks: original, guard_violations: guardHits }) + guardInstruction, WECHAT_REVIEW_SCHEMA, 12000, WECHAT_REVIEW_TIMEOUTS);
    const payload = result as ReviewPayload;
    const next = asBlocks(payload?.blocks);
    validateBlocks(original, next);
    validateProtectedFacts(original, next);
    const originalLength = bodyTextLength(original);
    const minimumLength = originalLength >= 1500 ? 1500 : Math.ceil(originalLength * 0.95);
    if (bodyTextLength(next) < minimumLength) throw new Error(`审稿后正文少于最低字数 ${minimumLength}，已保留原文`);
    if (hasNewGuardHit(input.title, input.digest, original, next)) throw new Error("審稿後出現新的紅線字");
    const changes = changesFrom(original, next, payload?.changes);
    const nextGuard = guardFor(input.title, input.digest, next);
    for (const hit of guardHits) {
      if (!nextGuard.blockers.some((candidate) => candidate.field === hit.field && candidate.word === hit.word && candidate.sentence === hit.sentence)) {
        changes.push({ original: hit.sentence, revised: "", reason: `移除禁用词：${hit.word}` });
      }
    }
    return { original_body: original, body: next, review_changes: changes, review_status: "成功" };
  } catch (error) {
    return { original_body: original, body: original, review_changes: [], review_status: "失敗", failure_reason: error instanceof Error ? error.message.slice(0, 240) : "審稿失敗" };
  }
}

