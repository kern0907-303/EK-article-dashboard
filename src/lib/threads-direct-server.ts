import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { THREADS_HOOK_IDS, THREADS_STRUCTURE_IDS, THREADS_METHOD_VERSION, WRITING_RULES_VERSION, buildThreadsJsonRepairPrompt, buildThreadsRewritePrompt, buildThreadsSelectionPrompt, buildThreadsWritingPrompt, checkThreadsParagraphs, checkThreadsWarnings, checkThreadsV2HardRules, sanitizeTopicSummary, threadsLengthRewriteReason, threadsStyleRewriteReasons, type ThreadsBrand, type ThreadsHookId, type ThreadsStructureId } from "@/data/skills/threads-method";
import { buildThreadsContentReviewPrompt, buildThreadsContentRewritePrompt, parseThreadsContentReview, reviewAndRewriteThreadsContent } from "@/data/skills/threads-content-review";
import { WRITING_RULES } from "@/data/skills/writing-rules";
import { getAIConfig, resolveProvider, robustJSONParse } from "@/lib/ai-provider";
import { pipelineDb } from "@/lib/auto-pipeline-server";
import { getSupabaseEnv, supabaseHeaders } from "@/lib/publish-queue";
import { inspectForPublish } from "@/lib/brand-guardrail";

const BRANDS: ThreadsBrand[] = ["abl", "i8", "nas"];
const THREADS_TIMES: Record<ThreadsBrand, string> = { abl: "20:10", i8: "06:10", nas: "06:10" };
const DAY_MS = 24 * 60 * 60 * 1000;
const safeError = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已遮蔽]")
  .replace(/AIzaSy[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
  .replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]").replace(/[\r\n\t]+/g, " ").slice(0, 240);

function taipeiDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function nextTaipeiDate(date: Date): string {
  const [year, month, day] = taipeiDate(date).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day) + DAY_MS).toISOString().slice(0, 10);
}

export function threadsScheduledAt(date: string, brand: ThreadsBrand): string {
  return new Date(`${date}T${THREADS_TIMES[brand]}:00+08:00`).toISOString();
}

function jsonFlag(value: unknown): boolean { return value === true || value === "true" || value === "yes"; }
function hashToken(value: string): string { return createHash("sha256").update(value).digest("hex"); }

async function callProvider(provider: "openai" | "anthropic" | "gemini", prompt: string): Promise<string> {
  const config = getAIConfig();
  const model = provider === "openai" ? config.model || "gpt-5.4-mini"
    : provider === "anthropic" ? config.anthropicModel || "claude-sonnet-4-6"
    : config.geminiModel || "gemini-flash-latest";
  let response: Response;
  if (provider === "openai") {
    if (!config.apiKey) throw new Error("OpenAI 金鑰未設定");
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" }, max_completion_tokens: 1200 }),
      signal: AbortSignal.timeout(75_000),
    });
  } else if (provider === "anthropic") {
    if (!config.anthropicApiKey) throw new Error("Anthropic 金鑰未設定");
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "Content-Type": "application/json", "x-api-key": config.anthropicApiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 1200, messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(75_000),
    });
  } else {
    if (!config.geminiApiKey) throw new Error("Gemini 金鑰未設定");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", maxOutputTokens: 1200 } }),
      signal: AbortSignal.timeout(75_000),
    });
  }
  if (!response.ok) throw new Error(`AI ${provider} HTTP ${response.status}: ${safeError(await response.text())}`);
  const payload = await response.json() as any;
  const text = provider === "openai" ? payload.choices?.[0]?.message?.content
    : provider === "anthropic" ? payload.content?.find((part: any) => part.type === "text")?.text
    : payload.candidates?.[0]?.content?.parts?.map((part: any) => part.text || "").join("");
  if (!String(text || "").trim()) throw new Error(`AI ${provider} 回傳空內容`);
  return String(text);
}

async function askAi(prompt: string): Promise<string> {
  const config = getAIConfig();
  const wanted = resolveProvider(config);
  const preferred = (["openai", "anthropic", "gemini"] as string[]).includes(wanted) ? wanted : "anthropic";
  const order = [preferred, ...["anthropic", "openai", "gemini"].filter((provider) => provider !== preferred)] as Array<"openai" | "anthropic" | "gemini">;
  const hasKey = (provider: "openai" | "anthropic" | "gemini") => provider === "openai" ? !!config.apiKey : provider === "anthropic" ? !!config.anthropicApiKey : !!config.geminiApiKey;
  const failures: string[] = [];
  for (const provider of order.filter(hasKey)) {
    try { return await callProvider(provider, prompt); }
    catch (error) { failures.push(`${provider}: ${safeError(error)}`); }
  }
  throw new Error(failures.length ? failures.join("；") : "沒有可用的文字模型金鑰");
}

function parseObject(text: string): Record<string, any> {
  const value = robustJSONParse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("AI 回覆不是 JSON 物件");
  return value as Record<string, any>;
}

interface TopicRow { id: string; summary: string | null; }
interface Selection { answers: boolean[]; structureType: ThreadsStructureId; hookId: ThreadsHookId; reason: string; }

async function selectScene(brand: ThreadsBrand, sceneSummary: string): Promise<{ selection: Selection | null; attempt: Record<string, unknown> }> {
  let result: Record<string, any>;
  try { result = parseObject(await askAi(buildThreadsSelectionPrompt(brand, sceneSummary))); }
  catch (error) { throw new Error(`選題判斷失敗：${safeError(error)}`); }
  const answers = Array.isArray(result.answers) ? result.answers.slice(0, 3).map(jsonFlag) : [];
  const structureType = THREADS_STRUCTURE_IDS.find((id) => id === result.structureType);
  const hookId = THREADS_HOOK_IDS.find((id) => id === result.hookId);
  const accepted = answers.length === 3 && answers.every(Boolean) && Boolean(structureType) && Boolean(hookId);
  const reason = String(result.reason || "").slice(0, 160);
  return {
    selection: accepted && structureType && hookId ? { answers, structureType, hookId, reason } : null,
    attempt: { answers, structureType: structureType || null, hookId: hookId || null, accepted, reason },
  };
}

async function selectTopic(brand: ThreadsBrand): Promise<{ topic: TopicRow | null; selection: Selection | null; attempts: Record<string, unknown>[] }> {
  const topics = await pipelineDb<TopicRow[]>("topic_ledger", `brand=eq.${brand}&status=eq.available&select=id,summary&order=created_at.desc`);
  const attempts: Record<string, unknown>[] = [];
  for (const [index, topic] of topics.entries()) {
    const sceneSummary = sanitizeTopicSummary(topic.summary);
    if (!sceneSummary) { attempts.push({ topicId: topic.id, rank: index + 1, answers: [], structureType: null, accepted: false, reason: "empty_summary" }); continue; }
    const decision = await selectScene(brand, sceneSummary);
    attempts.push({ topicId: topic.id, rank: index + 1, ...decision.attempt });
    if (decision.selection) return { topic, selection: decision.selection, attempts };
  }
  return { topic: null, selection: null, attempts };
}

function countCharacters(text: string): number { return Array.from(text.trim()).length; }
async function extractPost(text: string, basePrompt: string): Promise<{ post: string; exampleAnswers: boolean[]; readerAction: string }> {
  let result: Record<string, any>;
  try {
    result = parseObject(text);
  } catch {
    result = parseObject(await askAi(buildThreadsJsonRepairPrompt({ basePrompt, response: text.slice(0, 4000) })));
  }
  const post = String(result.post || "").trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "").trim();
  const exampleAnswers = Array.isArray(result.exampleAnswers) ? result.exampleAnswers.slice(0, 3).map(jsonFlag) : [];
  return { post, exampleAnswers, readerAction: String(result.readerAction || "").trim() };
}

function threadsQualityReasons(post: { post: string; exampleAnswers: boolean[]; readerAction: string }, brand: ThreadsBrand): string[] {
  const length = countCharacters(post.post);
  const hardChecks = checkThreadsV2HardRules(post.post);
  const warningChecks = checkThreadsWarnings(post.post);
  const formatHit = /[—―─━–]|^\s*#{1,6}\s|\*\*/mu.test(post.post);
  const publishCheck = inspectForPublish(post.post, brand, "warm");
  return [
    ...hardChecks.hits.map((hit) => `硬性檢查：${hit}`),
    ...(threadsLengthRewriteReason(length) ? [threadsLengthRewriteReason(length) as string] : []),
    ...(post.exampleAnswers.length !== 3 || !post.exampleAnswers.every(Boolean) ? ["例子三問有未通過或未回答的題目"] : []),
    ...(!post.readerAction ? ["讀者看完能做什麼自評無法回答，需提供明確動作"] : []),
    ...(!warningChecks.stancePresent ? ["全文找不到『我』的判斷句"] : []),
    ...threadsStyleRewriteReasons(post.post),
    ...(formatHit ? ["正文含破折號或 Markdown 格式符號，改用純文字標點"] : []),
    ...(!publishCheck.passed ? [`品牌紅線未通過：${publishCheck.violatedWords.slice(0, 5).join("、")}`] : []),
  ].filter((reason, index, all) => all.indexOf(reason) === index);
}

async function writePost(brand: ThreadsBrand, sceneSummary: string, structureType: ThreadsStructureId, hookId: ThreadsHookId) {
  const basePrompt = buildThreadsWritingPrompt({ brand, sceneSummary, structureType, hookId });
  const first = await extractPost(await askAi(basePrompt), basePrompt);
  const firstReasons = threadsQualityReasons(first, brand);
  let final = first;
  let rewriteCount = 0;
  const formatRewriteAttempted = firstReasons.length > 0;
  if (formatRewriteAttempted) {
    final = await extractPost(await askAi(buildThreadsRewritePrompt({ basePrompt, draft: first.post, reason: firstReasons.join("；") })), basePrompt);
    rewriteCount += 1;
  }

  let reviewPass: boolean | null = null;
  let reviewFailedRuleIds: string[] = [];
  let finalFailedRuleIds: string[] = [];
  let reviewFix = "";
  let contentRewriteAttempted = false;
  let finalReasons = threadsQualityReasons(final, brand);
  if (!finalReasons.length) {
    const reviewResult = await reviewAndRewriteThreadsContent({
      post: final,
      review: async (post) => {
        try {
          return parseThreadsContentReview(await askAi(buildThreadsContentReviewPrompt({ brand, sceneSummary, post: post.post })));
        } catch {
          return parseThreadsContentReview("");
        }
      },
      rewrite: async (review) => {
        const prompt = buildThreadsContentRewritePrompt({ basePrompt, post: final.post, review });
        try {
          return await extractPost(await askAi(prompt), basePrompt);
        } catch {
          return final;
        }
      },
    });
    reviewPass = reviewResult.reviewPass;
    reviewFailedRuleIds = reviewResult.reviewFailedRuleIds;
    finalFailedRuleIds = reviewResult.finalFailedRuleIds;
    reviewFix = reviewResult.review.fix;
    contentRewriteAttempted = reviewResult.rewriteAttempted;
    if (contentRewriteAttempted) {
      final = reviewResult.post;
      rewriteCount += 1;
      finalReasons = threadsQualityReasons(final, brand);
    }
  }
  const warningChecks = checkThreadsWarnings(final.post);
  const paragraphChecks = checkThreadsParagraphs(final.post);
  const hardChecks = checkThreadsV2HardRules(final.post);
  const charCount = countCharacters(final.post);
  if (!final.post || charCount > 500) throw new Error(`Threads 正文長度 ${charCount}，需大於 0 且不超過 500 字`);
  const publishCheck = inspectForPublish(final.post, brand, "warm");
  if (!publishCheck.passed) throw new Error(`品牌紅線未通過：${publishCheck.violatedWords.slice(0, 5).join("、")}`);
  const contentReviewHits = finalFailedRuleIds.map((id) => {
    const rule = WRITING_RULES.find((item) => item.id === id);
    return `內容審稿 ${id}｜${rule?.title || "未知規則"}（重寫後未再次模型審稿）：${reviewFix}`;
  });
  return {
    post: final.post,
    exampleAnswers: final.exampleAnswers,
    qa: {
      writing_rules_version: WRITING_RULES_VERSION,
      threads_method_version: THREADS_METHOD_VERSION,
      review_pass: reviewPass,
      review_failed_rule_ids: reviewFailedRuleIds,
      final_failed_rule_ids: finalFailedRuleIds,
      rewrite_count: rewriteCount,
      hook_id: hookId,
      example_answers: final.exampleAnswers,
      example_all_passed: final.exampleAnswers.length === 3 && final.exampleAnswers.every(Boolean),
      reader_action: final.readerAction,
      rewrite_attempted: rewriteCount > 0,
      rewrite_attempt_count: rewriteCount,
      format_rewrite_attempted: formatRewriteAttempted,
      content_rewrite_attempted: contentRewriteAttempted,
      rewrite_reasons: firstReasons,
      needs_manual_review: finalReasons.length > 0 || finalFailedRuleIds.length > 0,
      manual_review_hits: [...finalReasons, ...contentReviewHits],
      ai_cliche: {
        not_but_is_count: warningChecks.notButIsCount,
        comparison_phrase_count: warningChecks.comparisonPhraseCount,
        starts_many_people: warningChecks.startsManyPeople,
        starts_invented_person: warningChecks.startsInventedPerson,
      },
      stance_present: warningChecks.stancePresent,
      warning_hits: [...new Set([...warningChecks.hits, ...paragraphChecks.hits, ...hardChecks.hits, ...finalReasons, ...contentReviewHits])],
      paragraphs: {
        count: paragraphChecks.count,
        lengths: paragraphChecks.lengths,
        max_char_count: paragraphChecks.maxLength,
        blank_line_separated: paragraphChecks.blankLineSeparated,
        passed: paragraphChecks.valid,
      },
      char_count: charCount,
    },
  };
}

/** 無副作用試稿入口：只呼叫模型，不讀寫 Supabase、排程佇列或 Telegram。 */
export async function previewThreadsDraft(input: { brand: ThreadsBrand; sceneSummary: string }): Promise<{ post: string; structureType: ThreadsStructureId; hookId: ThreadsHookId; qa: Record<string, any> }> {
  const sceneSummary = sanitizeTopicSummary(input.sceneSummary);
  if (!sceneSummary) throw new Error("題目場面摘要為空");
  const decision = await selectScene(input.brand, sceneSummary);
  if (!decision.selection) throw new Error(`題目未通過選題三問或型別／鉤子無效：${JSON.stringify(decision.attempt)}`);
  const written = await writePost(input.brand, sceneSummary, decision.selection.structureType, decision.selection.hookId);
  return { ...written, structureType: decision.selection.structureType, hookId: decision.selection.hookId };
}

async function updateRun(id: string, fields: Record<string, unknown>, status?: string) {
  await pipelineDb("threads_direct_daily_runs", `id=eq.${encodeURIComponent(id)}${status ? `&generation_status=eq.${encodeURIComponent(status)}` : ""}`, {
    method: "PATCH", body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
}

async function getHistoricalHitRates(brand: ThreadsBrand, qa: Record<string, any>) {
  const rows = await pipelineDb<Array<{ qa_json: Record<string, any> }>>("threads_direct_daily_runs", `brand=eq.${brand}&generation_status=eq.generated&select=qa_json&order=created_at.desc&limit=99`);
  const history = rows.map((row) => row.qa_json || {});
  const cliche = history.map((item) => item.ai_cliche || {});
  const count = history.length + 1;
  const currentWarnings: string[] = qa.warning_hits || [];
  const previousAnyCliche = cliche.filter((item) => Number(item.comparison_phrase_count ?? item.not_but_is_count ?? 0) > 1 || item.starts_many_people || item.starts_invented_person).length;
  const previousExampleFail = history.filter((item) => item.example_all_passed === false).length;
  const previousMissingStance = history.filter((item) => item.stance_present === false).length;
  return {
    sample_size: count,
    ai_cliche_any_rate: Number(((previousAnyCliche + (clicheFlagsCurrent(qa) ? 1 : 0)) / count).toFixed(3)),
    example_questions_fail_rate: Number(((previousExampleFail + (qa.example_all_passed === false ? 1 : 0)) / count).toFixed(3)),
    missing_stance_rate: Number(((previousMissingStance + (qa.stance_present === false ? 1 : 0)) / count).toFixed(3)),
    any_warning_rate: Number(((history.filter((item) => Array.isArray(item.warning_hits) && item.warning_hits.length).length + (currentWarnings.length ? 1 : 0)) / count).toFixed(3)),
  };
}

function clicheFlagsCurrent(qa: Record<string, any>): boolean {
  const cliche = qa.ai_cliche || {};
  return Number(cliche.comparison_phrase_count ?? cliche.not_but_is_count ?? 0) > 1 || Boolean(cliche.starts_many_people) || Boolean(cliche.starts_invented_person);
}

async function rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const env = getSupabaseEnv();
  if (!env) throw new Error("Supabase 尚未設定");
  const response = await fetch(`${env.url}/rest/v1/rpc/${name}`, {
    method: "POST", headers: supabaseHeaders(env.key), body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Supabase RPC ${name} 失敗（${response.status}）：${safeError(await response.text())}`);
  return response.json() as Promise<T>;
}

async function notifyReview(row: { id: string; queue_id: string; brand: ThreadsBrand; structure_type: string; original_content: string; needs_manual_review?: boolean; manual_review_hits?: string[] }, formBaseUrl: string, rawToken: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("Telegram 通知未設定");
  const records = await pipelineDb<Array<{ review_token_hash: string }>>("threads_direct_daily_runs", `id=eq.${encodeURIComponent(row.id)}&review_status=eq.awaiting&select=review_token_hash`);
  const linkToken = rawToken;
  if (!linkToken || !records[0]?.review_token_hash || hashToken(linkToken) !== records[0].review_token_hash) throw new Error("審稿連結憑證遺失");
  const link = new URL(formBaseUrl);
  link.searchParams.set("queue_id", row.queue_id);
  link.searchParams.set("token", linkToken);
  const brandName = row.brand === "abl" ? "艾伯林量子調頻" : row.brand === "nas" ? "平衡空間" : "初八企業顧問";
  const message = [
    `Threads 隔日稿｜${brandName}`,
    `品牌：${brandName}`,
    `結構型：${row.structure_type}`,
    ...(row.needs_manual_review ? ["⚠️ 需人工看", ...(row.manual_review_hits || []).map((hit) => `- ${hit}`)] : []),
    "全文：",
    row.original_content,
    "選擇：通過／擋下／修改後通過",
    `n8n Form：${link.toString()}`,
  ].join("\n");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: message, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Telegram 通知失敗（${response.status}）`);
  await pipelineDb("threads_direct_daily_runs", `id=eq.${encodeURIComponent(row.id)}&review_status=eq.awaiting`, {
    method: "PATCH", body: JSON.stringify({ notified_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  });
}

export async function generateThreadsForTomorrow(now = new Date(), force = false): Promise<{ postingDate: string; generated: string[]; noTopic: string[]; skipped: string[]; failed: Array<{ brand: ThreadsBrand; error: string }>; notified: string[] }> {
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const clock = formatter.format(now);
  if (!force && clock < "21:30") throw new Error("每日產稿只在台北時間 21:30 之後執行");
  const reviewEnabled = String(process.env.THREADS_REVIEW_ENABLED || "true").trim().toLowerCase() !== "false";
  const formBaseUrl = process.env.N8N_THREADS_REVIEW_FORM_URL || "";
  if (reviewEnabled && (!formBaseUrl || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID)) throw new Error("把關已開啟，但 n8n Form 或 Telegram 尚未設定；停止建立待發排程");

  const postingDate = nextTaipeiDate(now);
  const result = { postingDate, generated: [] as string[], noTopic: [] as string[], skipped: [] as string[], failed: [] as Array<{ brand: ThreadsBrand; error: string }>, notified: [] as string[] };
  for (const brand of BRANDS) {
    let activeRunId: string | undefined;
    try {
      let runs = await pipelineDb<any[]>("threads_direct_daily_runs", `brand=eq.${brand}&posting_date=eq.${postingDate}&select=*`);
      let run = runs[0];
      if (run && run.generation_status === "generated") {
        if (reviewEnabled && run.review_status === "awaiting" && !run.notified_at) {
          await pipelineDb("social_publish_queue", `id=eq.${encodeURIComponent(run.queue_id)}&status=eq.pending`, {
            method: "PATCH", body: JSON.stringify({ status: "cancelled", error: "把關通知結果不明，已保守取消", updated_at: now.toISOString() }),
          });
          await updateRun(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: "把關通知結果不明，已保守取消" });
          result.failed.push({ brand, error: "把關通知結果不明，已保守取消" });
        } else result.skipped.push(brand);
        continue;
      }
      if (run && ["no_topic", "generating"].includes(run.generation_status)) { result.skipped.push(brand); continue; }
      if (run?.generation_status === "failed") {
        const retried = await pipelineDb<any[]>("threads_direct_daily_runs", `id=eq.${encodeURIComponent(run.id)}&generation_status=eq.failed`, {
          method: "PATCH", body: JSON.stringify({ generation_status: "generating", error_reason: null, updated_at: now.toISOString() }),
        });
        if (!retried.length) { result.skipped.push(brand); continue; }
        run = { ...run, generation_status: "generating" };
      } else if (!run) {
        const claimed = await pipelineDb<any[]>("threads_direct_daily_runs", "on_conflict=brand,posting_date", {
          method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: JSON.stringify({ brand, posting_date: postingDate, generation_status: "generating", review_status: "not_required", created_at: now.toISOString(), updated_at: now.toISOString() }),
        });
        run = claimed[0];
        if (!run?.id) { result.skipped.push(brand); continue; }
      }
      activeRunId = String(run.id);

      const selected = await selectTopic(brand);
      if (!selected.topic || !selected.selection) {
        await updateRun(run.id, { generation_status: "no_topic", selection_attempts: selected.attempts, error_reason: null });
        result.noTopic.push(brand);
        continue;
      }
      const sceneSummary = sanitizeTopicSummary(selected.topic.summary);
      const written = await writePost(brand, sceneSummary, selected.selection.structureType, selected.selection.hookId);
      const qa: Record<string, any> = { ...written.qa, hook_id: selected.selection.hookId, selection_all_questions_passed: true, selection_attempt_count: selected.attempts.length };
      qa.warning_hit_rates = await getHistoricalHitRates(brand, qa);
      const rawToken = reviewEnabled ? randomBytes(24).toString("base64url") : "";
      const queueId = await rpc<string>("threads_enqueue_direct_post", {
        p_brand: brand, p_posting_date: postingDate, p_scheduled_at: threadsScheduledAt(postingDate, brand),
        p_topic_id: selected.topic.id, p_structure_type: selected.selection.structureType, p_content: written.post,
        p_review_token_hash: reviewEnabled ? hashToken(rawToken) : null, p_review_enabled: reviewEnabled,
        p_selection_attempts: selected.attempts, p_qa_json: qa,
      });
      result.generated.push(brand);
      if (reviewEnabled) {
        const row = { id: run.id, queue_id: queueId, brand, structure_type: selected.selection.structureType, original_content: written.post, needs_manual_review: written.qa.needs_manual_review === true, manual_review_hits: written.qa.manual_review_hits as string[] };
        try {
          await notifyReview(row, formBaseUrl, rawToken);
          result.notified.push(brand);
        } catch (error) {
          const env = getSupabaseEnv();
          if (env) {
            await fetch(`${env.url}/rest/v1/social_publish_queue?id=eq.${encodeURIComponent(queueId)}&status=eq.pending`, {
              method: "PATCH", headers: supabaseHeaders(env.key), body: JSON.stringify({ status: "cancelled", error: "把關通知未送達，已保守取消" }), cache: "no-store",
            });
          }
          await updateRun(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: safeError(error) });
          result.failed.push({ brand, error: safeError(error) });
        }
      }
    } catch (error) {
      if (activeRunId) {
        try { await updateRun(activeRunId, { generation_status: "failed", error_reason: safeError(error) }, "generating"); }
        catch (writeError) { console.error("[threads-direct] failed to record run failure:", safeError(writeError)); }
      }
      result.failed.push({ brand, error: safeError(error) });
    }
  }
  return result;
}

export async function applyThreadsReview(input: { queueId: string; token: string; action: string; editedContent?: string }): Promise<{ ok: true; action: string; modified: boolean }> {
  if (!/^[0-9a-f-]{36}$/iu.test(input.queueId) || input.token.length < 24) throw new Error("審稿連結資料不正確");
  if (!["approve", "block", "edit_and_approve"].includes(input.action)) throw new Error("選擇的審稿動作無效");
  if (input.action === "edit_and_approve") {
    const content = String(input.editedContent || "").trim();
    if (countCharacters(content) < 150 || countCharacters(content) > 250) throw new Error("修改後正文需在 150 到 250 字之間");
    const rows = await pipelineDb<Array<{ brand: ThreadsBrand }>>("threads_direct_daily_runs", `queue_id=eq.${encodeURIComponent(input.queueId)}&select=brand&limit=1`);
    if (!rows[0]) throw new Error("找不到這則 Threads 排程");
    if (!inspectForPublish(content, rows[0].brand, "warm").passed) throw new Error("修改後內容未通過品牌紅線");
  }
  return rpc("threads_apply_direct_review", {
    p_queue_id: input.queueId, p_review_token_hash: hashToken(input.token), p_action: input.action,
    p_edited_content: input.action === "edit_and_approve" ? String(input.editedContent || "").trim() : null,
  });
}
