import { checkErickRules } from "@/data/skills/erick-corrections";
import { findComparisonPhraseSentences } from "@/data/skills/threads-method";
import { callErickCOO } from "@/lib/ai-provider";
import { getPipelineProvider } from "@/lib/ai-setting-server";

export type SentenceRepairCategory = "comparison" | "title" | "opener";

export interface SentenceRepairTarget {
  original: string;
  category: SentenceRepairCategory;
}

export interface SentenceRepairModelInput {
  target: SentenceRepairTarget;
  brandName?: string;
  previous: string;
  next: string;
  prompt: string;
}

export interface SentenceRepairModelResult {
  replacement: string;
  provider?: "openai" | "gemini";
}

export interface SentenceRepairSummary {
  text: string;
  repairs: number;
  comparison: number;
  title: number;
  opener: number;
  skipped: number;
  providers: Array<"openai" | "gemini">;
  notes: string[];
}

export type SentenceRepairModel = (input: SentenceRepairModelInput) => Promise<SentenceRepairModelResult | null>;

function sentenceAround(text: string, start: number, end: number): { previous: string; next: string } {
  const previousText = text.slice(0, start).trim();
  const nextText = text.slice(end).trim();
  const previous = previousText.match(/[^。！？!?\n]+[。！？!?]?$/u)?.[0] || "";
  const next = nextText.match(/^[^。！？!?\n]+[。！？!?]?/u)?.[0] || "";
  return { previous: previous.trim(), next: next.trim() };
}

function extractReplacement(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const first = trimmed.indexOf("{");
    const last = trimmed.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return extractReplacement(JSON.parse(trimmed.slice(first, last + 1)));
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.replacement === "string") return record.replacement.trim();
    if (typeof record.social_copy === "string") return extractReplacement(record.social_copy);
  }
  return "";
}

function buildPrompt(input: SentenceRepairModelInput): string {
  const titleRule = input.target.category === "title"
    ? "這是標題，改後不得比原標題多超過 5 個字，也不可使用先否定再肯定的句型。"
    : "";
  const openerRule = input.target.category === "opener"
    ? "段落開頭不可使用很多人、大多數人、多數人、最近、有個人、有個女生、有個男生、在這個時代、你是否曾經、我們都知道。"
    : "";
  return [
    "你只做逐句修正，不要重寫全文。只能改指定的原句，其他文字一個字都不要動。",
    "【SENTENCE_REPAIR_JSON_V1】只回傳一個 JSON 物件：{\"replacement\":\"改好的同一句\"}，不要 Markdown、說明或多個版本。",
    "把先否定再肯定的對比改成直述句，不要用另一種對比句替代，不要刪掉整段，也不要補新事實。",
    "輸出前自查：改好的句子不可含「不是」「並不是」「不在」「沒有」「不需要」「不代表」「不一定」「不只」「與其」「而是」「只是」「在於」「更是」「不如」「表面上」「看起來」「以為」「其實」等對比轉折詞；若原句是「不是 A，而是 B」，可改成「根源在 B」或「真正要處理的是 B」這種直述句。",
    "維持原句意思與語氣；不要用形容讀者狀態的卡字。",
    titleRule,
    openerRule,
    `上一句（只作上下文，不可修改）：${input.previous || "（無）"}`,
    `原句（唯一允許修改）：${input.target.original}`,
    `下一句（只作上下文，不可修改）：${input.next || "（無）"}`,
  ].filter(Boolean).join("\n");
}

async function defaultModel(input: SentenceRepairModelInput): Promise<SentenceRepairModelResult | null> {
  const response = await callErickCOO(
    [],
    input.brandName || "Erick 個人品牌",
    await getPipelineProvider(),
    "expert",
    "maya_iris",
    { reviseMode: true, maya: buildPrompt(input), iris: "" },
    undefined,
    undefined,
    "facebook",
  );
  const replacement = extractReplacement(response.dispatchData?.social_copy || response.content);
  if (!replacement) return null;
  const provider = response.provider === "gemini" ? "gemini" : response.provider === "openai" ? "openai" : undefined;
  return { replacement, provider };
}

function uniqueTargets(targets: SentenceRepairTarget[]): SentenceRepairTarget[] {
  const seen = new Set<string>();
  return targets.filter((target) => {
    const key = `${target.category}\u0000${target.original}`;
    if (!target.original.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function exactSentenceForHit(text: string, hit: string): string {
  if (text.includes(hit)) return hit;
  const sentences = String(text || "").split(/(?<=[。！？!?])|\n+/u).map((part) => part.trim()).filter(Boolean);
  for (let index = 0; index < sentences.length - 1; index += 1) {
    if (`${sentences[index]} ${sentences[index + 1]}` === hit) return sentences[index];
  }
  return hit;
}

export function sentenceRepairTargets(text: string, brand: string): SentenceRepairTarget[] {
  const title = String(text || "").split(/\r?\n/u)[0]?.trim() || "";
  const targets: SentenceRepairTarget[] = [];
  if (title && findComparisonPhraseSentences(title).length) targets.push({ original: title, category: "title" });

  let keptBodyComparison = false;
  for (const sentence of findComparisonPhraseSentences(text)) {
    if (sentence === title && findComparisonPhraseSentences(title).length) continue;
    if (!keptBodyComparison) {
      keptBodyComparison = true;
      continue;
    }
    targets.push({ original: exactSentenceForHit(text, sentence), category: "comparison" });
  }
  for (const hit of checkErickRules(text, brand).hits) {
    if (hit.id === "E3-opener") targets.push({ original: hit.sentence.trim(), category: "opener" });
  }
  return uniqueTargets(targets);
}

export async function repairNamedSentences(
  text: string,
  targets: SentenceRepairTarget[],
  options: { model?: SentenceRepairModel; brandName?: string } = {},
): Promise<SentenceRepairSummary> {
  let output = String(text || "");
  let repairs = 0;
  let comparison = 0;
  let title = 0;
  let opener = 0;
  let skipped = 0;
  const providers: Array<"openai" | "gemini"> = [];
  const notes: string[] = [];
  const model = options.model || defaultModel;

  for (const target of uniqueTargets(targets)) {
    const first = output.indexOf(target.original);
    const last = output.lastIndexOf(target.original);
    if (first < 0) {
      skipped += 1;
      notes.push(`找不到原句，跳過：${target.original}`);
      continue;
    }
    if (first !== last) {
      skipped += 1;
      notes.push(`原句出現不只一次，跳過：${target.original}`);
      continue;
    }
    const end = first + target.original.length;
    const context = sentenceAround(output, first, end);
    const input: SentenceRepairModelInput = { target, brandName: options.brandName, ...context, prompt: "" };
    input.prompt = buildPrompt(input);
    let result: SentenceRepairModelResult | null = null;
    try {
      result = await model(input);
    } catch (error) {
      skipped += 1;
      notes.push(`模型失敗，跳過：${target.original}（${error instanceof Error ? error.message.slice(0, 120) : "未知錯誤"}）`);
      continue;
    }
    const replacement = result ? extractReplacement(result.replacement) : "";
    if (!replacement || replacement === target.original) {
      skipped += 1;
      notes.push(`模型沒有提供新句子，跳過：${target.original}`);
      continue;
    }
    if (findComparisonPhraseSentences(replacement).length) {
      skipped += 1;
      notes.push(`替換句仍含對比句，跳過：${target.original}`);
      continue;
    }
    if (target.category === "title" && replacement.length > target.original.length + 5) {
      skipped += 1;
      notes.push(`標題改寫超過原長度 5 字，跳過：${target.original}`);
      continue;
    }
    output = output.slice(0, first) + replacement + output.slice(end);
    repairs += 1;
    if (target.category === "comparison") comparison += 1;
    if (target.category === "title") title += 1;
    if (target.category === "opener") opener += 1;
    if (result?.provider && !providers.includes(result.provider)) providers.push(result.provider);
  }

  return { text: output, repairs, comparison, title, opener, skipped, providers, notes };
}
