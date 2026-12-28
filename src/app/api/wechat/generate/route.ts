import { NextRequest, NextResponse } from "next/server";
import { completeJson, JsonCompletionError, type JsonCompletionSchema } from "@/lib/social-image-server";
import { getWechatArticle, updateWechatArticle } from "@/lib/wechat-server";
import type { WechatBlock } from "@/lib/wechat-render";
import { RED_LINES } from "@/lib/wechat-guard";
import { reviewWechatBlocks } from "@/lib/wechat-review";
import type { WechatArticle, WechatBrief } from "@/lib/wechat-server";

export const maxDuration = 360;

const PROMPT_RED_LINES = RED_LINES.filter((word) => !["—", "─", "–"].includes(word));

export const SYSTEM = `你是和频共振服务号的中文编辑。只输出合法 JSON，不要 Markdown 代码围栏。
使用简体中文和大陆自然口语，正文 1800 到 2300 字（不含标题与图片描述，写不满 1800 字视为未完成）。正文少于 1800 字视为未完成，请继续写满。标题最多 32 字，摘要最多 120 字。
从一个真实存在的物理现象切入（例如共振、阻尼、惯性、拍频），先讲清楚它，再用心理学角度分析日常处境；物理只作比喻。
一篇只讲一个论点；段落 1 到 3 句；h2 共 3 到 4 个，key 共 1 到 3 个，image 2 到 3 个并各附英文图片描述，cta 最多一个。cta 写一句邀请，可以写「和频共振提供个人分析报告，使用信息场分析设备」，但 cta 里不要出现「作用机制尚未得到科学证实」或意思相同的说法。
语气要有温度，题目、论点、段落顺序和结构照旧，只改说法：写现象和处境时，带出当下的小动作和心里的感觉；点出原因之后，补一句体谅读者的话；术语和书面词换成平常说话（例如不写「肌肉记忆还没有形成」，写「身体还没记住怎么做」）。温度来自具体感受，不靠堆形容词、空泛安慰或感叹号，也不为此另加故事、人物或第二个场景。
不说物理学证明了心理或报告结论，不宣称频率能改变身体或情绪，不编造研究、数据、书名、客户见证；不确定就不写。
不写价格，不预告下一篇，不用破折号，不留待补标记，不加故事为示意声明。不要用卡住、卡点、卡关描述读者的处境，核心说法是内在规则的对齐；少用撑、扛，改写成生活画面。
唯一商品名称是个人分析报告，只有题目需要时才提；只有正文中段介绍它时才保留：使用信息场分析设备，其作用机制尚未得到科学证实。
输出对象必须有 title、digest、blocks、coverPrompt。blocks 只能是 {type:"p"|"h2"|"key"|"image"|"cta",text}，图片额外有 url、alt、prompt。
以下词一律不要出现：${PROMPT_RED_LINES.join("、")}。`;

type GeneratedArticle = { title: string; digest: string; blocks: WechatBlock[]; coverPrompt: string };

function repairJsonQuotes(candidate: string): string {
  let repaired = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < candidate.length; index += 1) {
    const char = candidate[index];
    if (char === "\\" && inString && !escaped) { escaped = true; repaired += char; continue; }
    if (char === '"' && !escaped) {
      if (!inString) { inString = true; repaired += char; }
      else {
        const next = candidate.slice(index + 1).match(/\S/)?.[0] || "";
        if (next && ![",", "}", "]", ":"].includes(next)) repaired += '\\"';
        else { inString = false; repaired += char; }
      }
    } else repaired += char;
    escaped = false;
  }
  return repaired;
}

function parseJsonText(raw: string, kind: "object" | "array"): unknown {
  const opening = kind === "array" ? "[" : "{";
  const closing = kind === "array" ? "]" : "}";
  const start = raw.indexOf(opening);
  const end = raw.lastIndexOf(closing);
  if (start < 0 || end <= start) throw new Error(`找不到 JSON ${kind === "array" ? "陣列" : "物件"}`);
  const candidate = raw.slice(start, end + 1);
  try { return JSON.parse(candidate) as unknown; }
  catch { return JSON.parse(repairJsonQuotes(candidate)) as unknown; }
}

export const ARTICLE_JSON_SCHEMA: JsonCompletionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string" },
    digest: { type: "string" },
    blocks: {
      type: "array",
      minItems: 2,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          type: { type: "string", enum: ["p", "h2", "key", "image", "cta"] },
          text: { type: "string" },
          url: { type: "string" },
          alt: { type: "string" },
          prompt: { type: "string" },
        },
        required: ["type", "text", "url", "alt", "prompt"],
      },
    },
    coverPrompt: { type: "string" },
  },
  required: ["title", "digest", "blocks", "coverPrompt"],
};

function normalizeGenerated(value: unknown): GeneratedArticle {
  if (!value || typeof value !== "object") throw new Error("模型回传不是 JSON 物件");
  const valueRow = value as Record<string, unknown>;
  let blocksValue: unknown = valueRow.blocks;
  if (typeof blocksValue === "string") {
    try { blocksValue = parseJsonText(blocksValue, "array"); }
    catch { throw new Error("模型回传的 blocks 不是可读取的 JSON"); }
  }
  if (typeof valueRow.title !== "string" || typeof valueRow.digest !== "string" || !Array.isArray(blocksValue) || typeof valueRow.coverPrompt !== "string") throw new Error("模型回传缺少文章字段");
  const blocks = blocksValue.flatMap((item): WechatBlock[] => {
    if (!item || typeof item !== "object") throw new Error("模型回传的区块格式错误");
    const row = item as Record<string, unknown>;
    if (row.type === "image") return [{ type: "image", url: typeof row.url === "string" ? row.url : "", alt: typeof row.alt === "string" ? row.alt : "", prompt: typeof row.prompt === "string" ? row.prompt : "" }];
    if (row.type === "p" || row.type === "h2" || row.type === "key" || row.type === "cta") {
      if (typeof row.text !== "string") throw new Error("模型回传的文字区块缺少 text");
      return [{ type: row.type, text: row.text }];
    }
    throw new Error("模型回传了不支援的区块类型");
  });
  if (!blocks.some((item) => item.type !== "image" && item.text.trim())) throw new Error("模型回传的正文为空");
  if (blocks.filter((item) => item.type === "image").length < 2) throw new Error("模型回传的内文图少于两张");
  return { title: valueRow.title.trim().slice(0, 32), digest: valueRow.digest.trim().slice(0, 120), blocks: blocks.slice(0, 80), coverPrompt: valueRow.coverPrompt.trim() };
}

export function parseGenerated(raw: string | unknown): GeneratedArticle {
  if (typeof raw !== "string") return normalizeGenerated(raw);
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return normalizeGenerated(parseJsonText(cleaned, "object"));
}

ARTICLE_JSON_SCHEMA.validate = (value) => { parseGenerated(value); };

export function buildGenerateUser(topic: string, brief?: WechatBrief | null, series?: string | null, seriesNo?: number | null): string {
  if (!brief) return `题目：${topic}\n请直接输出符合结构的 JSON。`;
  const unitLine = brief.unitQuestion ? `本单元要回答：${brief.unitQuestion}` : "";
  return `系列：${series || ""}，第 ${seriesNo || ""} 篇${unitLine ? `；${unitLine}` : ""}
标题（固定，不要改）：${brief.title}
读者心里的问题：${brief.readerQuestion}
切入的物理现象：${brief.physics}（只讲这个现象，讲清楚它真实的样子；年份、人名、地点只写有把握的）
心理学落点：${brief.psychology}
文章要回答读者心里的问题，物理现象只作比喻。
请直接输出符合结构的 JSON。`;
}

function bodyTextLength(blocks: WechatBlock[]): number {
  return blocks.filter((block) => block.type !== "image").reduce((total, block) => total + block.text.length, 0);
}

export function mergeSupplement(base: GeneratedArticle, supplement: GeneratedArticle): GeneratedArticle {
  const originalTexts = new Set(base.blocks.filter((block) => block.type !== "image").map((block) => block.text));
  const additions = supplement.blocks.filter((block): block is Extract<WechatBlock, { type: "p" }> => block.type === "p" && !originalTexts.has(block.text)).slice(0, 4);
  if (!additions.length) return base;
  const insertion = Math.max(1, Math.floor(base.blocks.length / 2));
  return { ...base, blocks: [...base.blocks.slice(0, insertion), ...additions, ...base.blocks.slice(insertion)] };
}

async function generate(article: Pick<WechatArticle, "topic" | "brief" | "series" | "series_no">): Promise<GeneratedArticle> {
  const startedAt = Date.now();
  const user = buildGenerateUser(article.topic, article.brief, article.series, article.series_no);
  // 三家各一次；Anthropic 給足生成時間，總模型等待時間仍限制在 240 秒內。
  const generated = parseGenerated(await completeJson(SYSTEM, user, ARTICLE_JSON_SCHEMA, 8000, { anthropic: 130_000, openai: 50_000, gemini: 50_000, total: 240_000 }));
  if (bodyTextLength(generated.blocks) >= 1500) return generated;
  const remaining = 240_000 - (Date.now() - startedAt);
  if (remaining <= 1_000) return generated;
  try {
    const supplementUser = `${user}

现有文章正文只有 ${bodyTextLength(generated.blocks)} 字。请保留下面已有 blocks 的文字、顺序、图片和标题不变，只在中段补写 2 到 4 个 p 区块，让正文达到至少 1500 字；返回完整 JSON。
现有文章：${JSON.stringify(generated)}`;
    const supplement = parseGenerated(await completeJson(SYSTEM, supplementUser, ARTICLE_JSON_SCHEMA, 8000, {
      anthropic: Math.min(100_000, remaining), openai: Math.min(40_000, remaining), gemini: Math.min(40_000, remaining), total: remaining,
    }));
    return mergeSupplement(generated, supplement);
  } catch (error) {
    console.warn("[wechat/generate] 字数补写失败，保留第一次生成", error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200));
    return generated;
  }
}

export function publicModelError(error: unknown): string {
  if (error instanceof JsonCompletionError) return error.kind === "call" ? `模型呼叫失败：${error.failures.map((failure) => `${failure.provider} ${failure.reason}`).join("；").slice(0, 300)}` : "模型回传格式错误";
  return "模型回传格式错误";
}

function modelErrorLog(error: unknown): Record<string, unknown> {
  if (error instanceof JsonCompletionError) return { failures: error.failures, kind: error.kind };
  return { error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300) };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = typeof body.id === "string" ? body.id : "";
    const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 200) : "";
    if (!id || !topic) return NextResponse.json({ success: false, error: "缺少文章 ID 或题目" }, { status: 400 });
    const article = await getWechatArticle(id);
    if (!article) return NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    if (article.status === "sending") return NextResponse.json({ success: false, error: "文章正在送出，请稍候" }, { status: 409 });
    if (article.status === "unknown") return NextResponse.json({ success: false, error: "结果不明，请先确认草稿箱，不会自动重送" }, { status: 409 });
    let generated: GeneratedArticle;
    try {
      generated = await generate({ topic, brief: article.brief, series: article.series, series_no: article.series_no });
    } catch (error) {
      console.error("[wechat/generate]", modelErrorLog(error));
      return NextResponse.json({ success: false, error: `文章生成失败：${publicModelError(error)}，已保留原内容` }, { status: 502 });
    }
    const fixedTitle = article.brief?.title || generated.title;
    const reviewed = await reviewWechatBlocks({ title: fixedTitle, digest: generated.digest, body: generated.blocks });
    if (reviewed.review_status === "失敗") console.error("[wechat/generate] 审稿失败：", reviewed.failure_reason || "未知原因");
    const updated = await updateWechatArticle(id, {
      topic, title: fixedTitle, digest: generated.digest, body: reviewed.body, original_body: reviewed.original_body,
      review_changes: reviewed.review_changes, review_status: reviewed.review_status,
      review_error: reviewed.review_status === "失敗" ? (reviewed.failure_reason || "未知原因，已保留原文") : null,
      cover_prompt: generated.coverPrompt, cover_url: null, status: "draft",
      last_error: null,
      guard_result: null,
    });
    return NextResponse.json({ success: true, article: updated });
  } catch (error) {
    console.error("[wechat/generate]", { error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300) });
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "文章生成失败" }, { status: 500 });
  }
}
