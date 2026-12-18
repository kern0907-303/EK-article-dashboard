import type { WechatBlock } from "@/lib/wechat-render";

export interface WechatGuardArticle {
  title: string;
  digest: string;
  body: WechatBlock[];
  coverUrl: string | null;
}

export interface WechatGuardHit {
  field: "title" | "digest" | "body" | "image_alt" | "format";
  word: string;
  sentence: string;
  blockIndex?: number;
}

export interface WechatGuardResult {
  passed: boolean;
  blockers: WechatGuardHit[];
  htmlBytes: number;
  htmlLength: number;
  override?: { at: string; words: string[] };
}

export interface WechatGuardOptions {
  publicImagePrefix: string;
}

export const RED_LINES = [
  "算命", "运势", "占卜", "风水", "脉轮", "灵魂", "能量", "量子", "疗愈", "觉醒", "玄学", "命理", "开运", "改命",
  "卡住", "卡点", "卡关",
  "诊断", "治疗", "疗效", "治愈", "根治", "调理", "止痛", "改善睡眠", "抑郁症", "焦虑症", "心理咨询",
  "保证", "准确率", "百分百", "唯一", "全网第一", "行业第一", "最有效", "最专业", "最准",
  "科学证明", "物理学证明", "物理检测", "频率能改变", "频率可以改变", "频率能治",
  "艾伯林", "ABL", "平衡空间", "NAS", "初八", "I8", "艾瑞克", "Erick", "TimeWaver",
  "待补", "需补", "待确认", "TODO", "—", "─", "–",
];
export const TEXT_GUARD_FIELDS = ["title", "digest", "body", "image_alt"] as const;
const NEGATIONS = ["不能替代", "不是", "不等于", "不提供", "没有", "尚未"];

export function applyWechatGuardOverride(guard: WechatGuardResult, allowRedLines: boolean, at: string): WechatGuardResult {
  if (!allowRedLines) return guard;
  const textHits = guard.blockers.filter((hit) => (TEXT_GUARD_FIELDS as readonly string[]).includes(hit.field));
  const formatHits = guard.blockers.filter((hit) => !(TEXT_GUARD_FIELDS as readonly string[]).includes(hit.field));
  if (textHits.length > 0 && formatHits.length === 0) return { ...guard, passed: true, blockers: [], override: { at, words: [...new Set(textHits.map((hit) => hit.word))] } };
  return guard;
}

function sentenceParts(text: string): string[] {
  return text.split(/(?<=[。！？!?])|\n/u).map((part) => part.trim()).filter(Boolean);
}

function hasNegationBefore(sentence: string, word: string): boolean {
  const index = sentence.toLocaleLowerCase().indexOf(word.toLocaleLowerCase());
  if (index < 0) return false;
  const prefix = sentence.slice(0, index).trim();
  return NEGATIONS.some((negation) => prefix.endsWith(negation));
}

function hasRedLine(sentence: string, word: string): boolean {
  if (sentence.includes("尚未得到科学证实") && (word === "科学证明" || word === "物理学证明")) return false;
  if ((word === "科学证明" || word === "物理学证明" || word === "治疗" || word === "疗效" || word === "诊断" || word === "治愈" || word === "根治" || word === "调理" || word === "止痛" || word === "改善睡眠" || word === "心理咨询" || word === "唯一" || word === "保证" || word === "最有效" || word === "最专业" || word === "最准" || word === "百分百") && hasNegationBefore(sentence, word)) return false;
  return true;
}

function scanField(text: string, field: WechatGuardHit["field"], blockIndex?: number): WechatGuardHit[] {
  const hits: WechatGuardHit[] = [];
  for (const sentence of sentenceParts(text)) {
    for (const word of RED_LINES) {
      const found = /^[A-Za-z0-9]+$/.test(word)
        ? new RegExp(`\\b${word}\\b`, "i").test(sentence)
        : sentence.toLocaleLowerCase().includes(word.toLocaleLowerCase());
      if (found && hasRedLine(sentence, word)) hits.push({ field, word, sentence, ...(blockIndex === undefined ? {} : { blockIndex }) });
    }
  }
  return hits;
}

function formatHit(word: string, sentence: string): WechatGuardHit {
  return { field: "format", word, sentence };
}

export function checkWechatGuard(article: WechatGuardArticle, html: string, options: WechatGuardOptions): WechatGuardResult {
  const blockers = [
    ...scanField(article.title, "title"),
    ...scanField(article.digest, "digest"),
    ...article.body.flatMap((block, index) => block.type === "image" ? scanField(block.alt, "image_alt", index) : scanField(block.text, "body", index)),
  ];
  const htmlBytes = new TextEncoder().encode(html).byteLength;
  if (!article.title.trim()) blockers.push(formatHit("标题为空", article.title));
  if ([...article.title].length > 32) blockers.push(formatHit("标题超过32字", article.title));
  if ([...article.digest].length > 120) blockers.push(formatHit("摘要超过120字", article.digest));
  if (!article.body.some((block) => block.type !== "image" && block.text.trim())) blockers.push(formatHit("正文为空", ""));
  if (!article.coverUrl || !article.coverUrl.startsWith(options.publicImagePrefix)) blockers.push(formatHit("封面不是我方公开储存桶网址", article.coverUrl || ""));
  for (const block of article.body) {
    if (block.type === "image" && (!block.url || !block.url.startsWith(options.publicImagePrefix))) blockers.push(formatHit("内文图片不是我方公开储存桶网址", block.url || block.alt));
  }
  if (html.length >= 20_000) blockers.push(formatHit("HTML达到20000字符上限", String(html.length)));
  if (htmlBytes >= 1_000_000) blockers.push(formatHit("HTML达到1MB上限", String(htmlBytes)));
  return { passed: blockers.length === 0, blockers, htmlBytes, htmlLength: html.length };
}
