import { buildWritingRulesPrompt } from "../data/skills/writing-rules";
import { THREADS_HOOK_IDS, THREADS_STANCE_RULE, THREADS_STRUCTURE_IDS, buildThreadsSelectionPrompt, threadsBrandContext, type ThreadsBrand, type ThreadsHookId, type ThreadsStructureId } from "../data/skills/threads-method";
import type { TextModelCallUsage, TextModelSystem } from "./ai-text";

export type ThreadsCallKind = "selection" | "writing" | "rewrite" | "review" | "json_repair";
export type ThreadsUsageCall = TextModelCallUsage & { kind: ThreadsCallKind };

/** Anthropic Claude Sonnet 4.6 的官方最小快取前綴是 1,024 tokens。 */
export const THREADS_CACHE_MINIMUM_TOKENS = 1_024;
// 不引入 tokenizer；以 4 字元／token 的保守上限估算，低於此長度一律不設斷點。
const THREADS_CACHE_MINIMUM_CHARS = THREADS_CACHE_MINIMUM_TOKENS * 4;

export function buildThreadsCachePrefix(brand: ThreadsBrand): string {
  return [
    "Threads 同品牌共用提示前綴（同一品牌同一晚固定，不放題目、草稿或單次指示）：",
    `品牌與受眾：${threadsBrandContext(brand)}`,
    "寫作規則（依接話五步分組，每條都要套用）：",
    ...buildWritingRulesPrompt("threads"),
    THREADS_STANCE_RULE,
  ].join("\n");
}

export function buildThreadsCachedSystem(shared: string, dynamic: string): TextModelSystem {
  if (Array.from(shared).length < THREADS_CACHE_MINIMUM_CHARS) return `${shared}\n${dynamic}`.trim();
  return [
    { type: "text", text: shared, cache_control: { type: "ephemeral" } },
    ...(dynamic.trim() ? [{ type: "text" as const, text: dynamic.trim() }] : []),
  ];
}

export function buildThreadsBrandSystem(brand: ThreadsBrand, dynamic: string): TextModelSystem {
  return buildThreadsCachedSystem(buildThreadsCachePrefix(brand), dynamic);
}

export function summarizeThreadsUsage(calls: ThreadsUsageCall[]) {
  const count = (kind: ThreadsCallKind) => calls.filter((call) => call.kind === kind).length;
  const sum = (key: "inputTokens" | "outputTokens" | "estimatedCostUsd" | "cacheCreationInputTokens" | "cacheReadInputTokens") => {
    if (!calls.length) return 0;
    const values = calls.map((call) => call[key]);
    if (values.some((value) => typeof value !== "number")) return null;
    return Number((values as number[]).reduce((total, value) => total + value, 0).toFixed(8));
  };
  const cacheRead = calls.reduce((total, call) => total + (typeof call.cacheReadInputTokens === "number" ? call.cacheReadInputTokens : 0), 0);
  const cacheWrite = calls.reduce((total, call) => total + (typeof call.cacheCreationInputTokens === "number" ? call.cacheCreationInputTokens : 0), 0);
  const cacheTotal = cacheRead + cacheWrite;
  return {
    selection_count: count("selection"), writing_count: count("writing"),
    rewrite_count: count("rewrite"), review_count: count("review"), json_repair_count: count("json_repair"),
    call_count: calls.length, input_tokens: sum("inputTokens"), output_tokens: sum("outputTokens"),
    cache_creation_input_tokens: sum("cacheCreationInputTokens"), cache_read_input_tokens: sum("cacheReadInputTokens"),
    cache_hit_rate: cacheTotal ? Number((cacheRead / cacheTotal).toFixed(4)) : 0,
    estimated_cost_usd: sum("estimatedCostUsd"),
    estimated_cost_complete: calls.every((call) => call.estimatedCostUsd !== null),
    known_estimated_cost_usd: Number(calls.reduce((total, call) => total + (call.estimatedCostUsd || 0), 0).toFixed(8)), calls,
  };
}

export function buildBatchSelectionPrompt(brand: ThreadsBrand, topics: Array<{ number: number; summary: string }>) {
  const marker = "__THREADS_SCENE__";
  const original = buildThreadsSelectionPrompt(brand, marker).split("\n");
  const rules = original.filter((line) => !line.startsWith("題目場面摘要（") && !line.startsWith("只回 JSON："));
  return {
    system: [
      ...rules,
      "依題目編號順序逐題回答原本三問，遇到第一個三問全通過且結構型與鉤子合法的題目就停止。全部不通過時 selectedNumber、structureType、hookId 回 null。",
      '只回 JSON：{"selectedNumber":5,"structureType":"J1","hookId":"challenge","evaluations":[{"number":1,"answers":[true,false,true],"reason":"簡短理由"}]}。evaluations 依序列出已判斷的題目，包含選中的題目。只輸出 JSON。',
    ].join("\n"),
    user: JSON.stringify({ topics }),
  };
}

export type BatchTopic = { id: string; summary: string };
export type ParsedBatchSelection = {
  chosen: { topic: BatchTopic; structureType: ThreadsStructureId; hookId: ThreadsHookId; answers: boolean[]; reason: string } | null;
  attempts: Array<Record<string, unknown>>;
};

export const THREADS_SELECTION_BATCH_SIZE = 12;
export const THREADS_SELECTION_MAX_BATCHES = 2;

export function parseBatchSelection(result: Record<string, unknown>, topics: BatchTopic[], rejectedAt: string): ParsedBatchSelection {
  const evaluations = Array.isArray(result.evaluations) ? result.evaluations : [];
  const attempts: Array<Record<string, unknown>> = [];
  let chosen: { topic: BatchTopic; structureType: ThreadsStructureId; hookId: ThreadsHookId; answers: boolean[]; reason: string } | null = null;
  for (const [index, raw] of evaluations.entries()) {
    if (index >= topics.length || !raw || typeof raw !== "object" || raw.number !== index + 1 ||
      !Array.isArray(raw.answers) || raw.answers.length !== 3 || raw.answers.some((answer: unknown) => typeof answer !== "boolean")) {
      throw new Error("批次選題回覆的題號或三問格式不合法");
    }
    const answers = raw.answers as boolean[];
    const passed = answers.every(Boolean);
    const reason = String(raw.reason || "").slice(0, 160);
    if (passed) {
      const structureType = THREADS_STRUCTURE_IDS.find((id) => id === result.structureType);
      const hookId = THREADS_HOOK_IDS.find((id) => id === result.hookId);
      if (!structureType || !hookId) throw new Error("三問通過題目的 structureType 或 hookId 不合法");
      const selectedNumberMismatch = result.selectedNumber !== index + 1;
      const acceptedReason = selectedNumberMismatch
        ? [reason, "selectedNumber_mismatch"].filter(Boolean).join("；")
        : reason;
      chosen = { topic: topics[index], structureType, hookId, answers, reason: acceptedReason };
      attempts.push({ topicId: topics[index].id, rank: index + 1, answers, structureType, hookId, accepted: true, reason: acceptedReason });
      return { chosen, attempts };
    }
    attempts.push({ topicId: topics[index].id, rank: index + 1, answers, accepted: false, reason, rejected_at: rejectedAt });
  }
  if (evaluations.length !== topics.length || result.selectedNumber != null) throw new Error("批次選題回覆未涵蓋全部題目");
  return { chosen, attempts };
}

/**
 * 以最多兩批、每批十二題進行選題。候選題已先排除七天內拒絕的題目；
 * 只有第一批全部不通過且仍有候選題時，才會呼叫第二批。
 */
export async function selectTopicAcrossBatches(
  brand: ThreadsBrand,
  candidates: BatchTopic[],
  rejectedAt: string,
  request: (batch: BatchTopic[], prompt: ReturnType<typeof buildBatchSelectionPrompt>) => Promise<Record<string, unknown>>,
): Promise<ParsedBatchSelection> {
  const attempts: Array<Record<string, unknown>> = [];
  const maxCandidates = THREADS_SELECTION_BATCH_SIZE * THREADS_SELECTION_MAX_BATCHES;
  const limitedCandidates = candidates.slice(0, maxCandidates);
  for (let offset = 0; offset < limitedCandidates.length; offset += THREADS_SELECTION_BATCH_SIZE) {
    const batch = limitedCandidates.slice(offset, offset + THREADS_SELECTION_BATCH_SIZE);
    const prompt = buildBatchSelectionPrompt(brand, batch.map((topic, index) => ({ number: index + 1, summary: topic.summary })));
    const parsed = parseBatchSelection(await request(batch, prompt), batch, rejectedAt);
    attempts.push(...parsed.attempts);
    if (parsed.chosen) return { chosen: parsed.chosen, attempts };
  }
  return { chosen: null, attempts };
}

export function recentlyRejectedTopicIds(runs: Array<{ selection_attempts?: unknown }>, now: Date): Set<string> {
  const cutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const ids = new Set<string>();
  for (const run of runs) {
    if (!Array.isArray(run.selection_attempts)) continue;
    for (const attempt of run.selection_attempts) {
      const time = Date.parse(String(attempt?.rejected_at || ""));
      if (attempt?.accepted === false && typeof attempt.topicId === "string" && time > cutoff && time <= now.getTime()) ids.add(attempt.topicId);
    }
  }
  return ids;
}

// Only remove markup and normalize punctuation/paragraph separators.
export function normalizeThreadsFormatting(text: string): string {
  return text.replace(/\r\n?/g, "\n")
    .replace(/^\s*```(?:markdown|text)?\s*$/gim, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/\*\*\*([^\n]+?)\*\*\*/g, "$1")
    .replace(/\*\*([^\n]+?)\*\*/g, "$1")
    .replace(/__([^\n]+?)__/g, "$1")
    .replace(/(?<!\w)\*([^*\n]+?)\*(?!\w)/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^[ \t]*[—―─━–－-]{2,}[ \t]*$/gm, "")
    .replace(/[ \t]*[—―─━–－]+[ \t]*/g, (dash, offset: number, whole: string) => {
      const before = whole[offset - 1] || "\n";
      const after = whole[offset + dash.length] || "\n";
      return /[\n，。！？、：；「『（(]/u.test(before) || /[\n，。！？、：；」』）)]/u.test(after) ? "" : "，";
    })
    .replace(/\n(?:[ \t]*\n)*/g, "\n\n").trim();
}

export function countRejectionReasons(reasons: string[]): Record<string, number> {
  return Object.fromEntries([...new Set(reasons)].map((reason) => [reason, 1]));
}

export function weeklyRejectionCounts(runs: Array<{ qa_json?: Record<string, unknown> | null }>, current: Record<string, number>) {
  const counts: Record<string, number> = { ...current };
  for (const run of runs) {
    const previous = run.qa_json?.first_draft_rejection_counts;
    if (!previous || typeof previous !== "object" || Array.isArray(previous)) continue;
    for (const [reason, value] of Object.entries(previous)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) counts[reason] = (counts[reason] || 0) + value;
    }
  }
  return counts;
}

// Move dynamic source material into the user message while retaining the original rules.
export function separateThreadsPrompt(prompt: string, fields: Array<[string, string]>): { system: string; user: string };
export function separateThreadsPrompt(prompt: string, fields: Array<[string, string]>, brand: ThreadsBrand): { system: TextModelSystem; user: string };
export function separateThreadsPrompt(prompt: string, fields: Array<[string, string]>, brand?: ThreadsBrand): { system: TextModelSystem; user: string } {
  let system = prompt;
  const data: Record<string, string> = {};
  for (const [name, value] of fields) {
    if (!value || !system.includes(value)) continue;
    system = system.split(value).join(`〔使用者資料：${name}〕`);
    data[name] = value;
  }
  // Place the shared rules first so the cache prefix remains reusable across topics.
  const markers = ["寫作規則（依接話五步分組，每條都要套用）：", "寫作規則庫中 inPrompt=true 且適用此平台的 check 欄位（逐條核對）："];
  const marker = markers.find((value) => system.includes(value));
  if (marker) {
    const index = system.indexOf(marker);
    system = system.slice(index) + "\n\n" + system.slice(0, index).trimEnd();
  }
  if (!brand) return { system, user: JSON.stringify(data) };

  const shared = buildThreadsCachePrefix(brand);
  const sharedRules = [
    "寫作規則（依接話五步分組，每條都要套用）：",
    ...buildWritingRulesPrompt("threads"),
  ].join("\n");
  const dynamic = system
    .replace(`品牌與受眾：${threadsBrandContext(brand)}\n`, "")
    .replace(`品牌：${threadsBrandContext(brand)}\n`, "")
    .replace(`${sharedRules}\n`, "")
    .replace(`${THREADS_STANCE_RULE}\n`, "")
    .trim();
  return { system: buildThreadsCachedSystem(shared, dynamic), user: JSON.stringify(data) };
}

export async function prepareThreadsFirstDraft<T extends { post: string }>(
  raw: T, check: (post: T) => string[], rewrite: (post: T, reasons: string[]) => Promise<T>,
) {
  const first = { ...raw, post: normalizeThreadsFormatting(raw.post) };
  const reasons = check(first);
  const originalReasons = check(raw);
  const final = reasons.length ? await rewrite(first, reasons) : first;
  return { first, final: { ...final, post: normalizeThreadsFormatting(final.post) }, reasons, originalReasons, rewriteAttempted: reasons.length > 0 };
}
