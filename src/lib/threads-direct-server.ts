import { firstOpeningLine, openingLineIssue, isOpeningArm, type OpeningArm } from "@/lib/opening-line-experiment";
import { resolveThreadsOpening } from "@/lib/experiment-server";
import { checkErickRules, erickHardIssues, erickMinorTitles, erickRuleMetadata } from "@/data/skills/erick-corrections";
import "server-only";
import { AUTOMATIC_THREADS_BRANDS, isAutomaticThreadsBrand } from "@/lib/automatic-threads-brands";
import { createHash, randomBytes } from "node:crypto";
import { THREADS_HOOK_IDS, THREADS_STRUCTURE_IDS, THREADS_METHOD_VERSION, WRITING_RULES_VERSION, buildThreadsJsonRepairPrompt, buildThreadsRewritePrompt, buildThreadsSceneSummary, buildThreadsWritingPrompt, checkThreadsParagraphs, checkThreadsWarnings, checkThreadsV2HardRules, countComparisonPhrases, threadsLengthRewriteReason, threadsOpeningReviewIssues, threadsStyleRewriteReasons, type ThreadsBrand, type ThreadsHookId, type ThreadsStructureId } from "@/data/skills/threads-method";
import { buildContentReviewPrompt, buildContentRewritePrompt, classifyFinalReviewSeverity, findUnsupportedFactStatements, minorReviewRuleTitles, parseContentReview, reviewWithRewrites, validateA3Evidence, validateFactReviewEvidence } from "@/data/skills/threads-content-review";
import { WRITING_RULES } from "@/data/skills/writing-rules";
import { robustJSONParse } from "@/lib/ai-provider";
import { callConfiguredTextModel, callConfiguredTextModelWithUsage, callConfiguredTextModelOnceWithUsage, MeteredTextModelError, type TextModelCallUsage, type TextModelSystem } from "@/lib/ai-text";
import { buildBatchSelectionPrompt, buildThreadsBrandSystem, parseBatchSelection, selectTopicAcrossBatches, recentlyRejectedTopicIds, normalizeThreadsFormatting, prepareThreadsFirstDraft, countRejectionReasons, weeklyRejectionCounts, summarizeThreadsUsage, separateThreadsPrompt, type ThreadsCallKind, type ThreadsUsageCall } from "@/lib/threads-cost-controls";
import { pipelineDb } from "@/lib/auto-pipeline-server";
import { getSupabaseEnv, supabaseHeaders } from "@/lib/publish-queue";
import { inspectForPublish } from "@/lib/brand-guardrail";
import { notificationStateUnknown, sendTelegramMessage, telegramDeliveryUnknown, telegramErrorReason } from "@/lib/telegram-notify";
import { DELIVERY_RETRY_ATTEMPT_MARKER, DELIVERY_RETRY_EXHAUSTED_MARKER, DELIVERY_SYSTEM_HOLD_MARKER, DELIVERY_UNKNOWN_MARKER, deliveryRetryCount, deliveryRetryEligible, nextThreadsNotificationSlot } from "@/lib/threads-notification-recovery";
import { assertThreadsRevisionEligibility, buildThreadsFeedbackReviewPrompt, buildThreadsFeedbackRewritePrompt, buildThreadsRevisionFactSource, buildThreadsRevisionFeedbackHistory, buildThreadsRevisionNotificationMessage, feedbackRequestsTopicChange, finalizeThreadsRevisionSeverity, missingThreadsIndustryFeedbackReason, resolveThreadsReviewAction, rescheduleThreadsReviewIfNeeded, runThreadsReviewRevision, type ThreadsRevisionDraft } from "@/lib/threads-review-revision";

const THREADS_TIMES: Record<ThreadsBrand, string> = { abl: "20:10", i8: "06:10", nas: "06:10" };
const DAY_MS = 24 * 60 * 60 * 1000;
export const THREADS_DIRECT_RUN_CONFLICT_TARGET = "brand,posting_date";
export function shouldResumeThreadsAfterNotification(input: { notificationOk: boolean; majorReview: boolean; rewriteBlocked: boolean }): boolean {
  return input.notificationOk && !input.majorReview && !input.rewriteBlocked;
}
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

function parseObject(text: string): Record<string, unknown> {
  const value = robustJSONParse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("AI 回覆不是 JSON 物件");
  return value as Record<string, unknown>;
}

interface TopicRow { id: string; summary: string | null; }
interface Selection { answers: boolean[]; structureType: ThreadsStructureId; hookId: ThreadsHookId; reason: string; }

type MeteredThreadsCall = (prompt: string, kind: ThreadsCallKind, options?: {
  once?: boolean; system?: TextModelSystem; fields?: Array<[string, string]>; brand?: ThreadsBrand;
}) => Promise<string>;

function createMeteredThreadsCall(usageCalls: ThreadsUsageCall[], budgetUsd?: number): MeteredThreadsCall {
  return async (prompt, kind, options = {}) => {
      if (budgetUsd !== undefined) {
        if (usageCalls.some(c => c.estimatedCostUsd === null)) throw new Error("模型費用無法確認，停止預演");
        const spent = usageCalls.reduce((n, c) => n + (c.estimatedCostUsd || 0), 0);
        if (spent + 0.15 > budgetUsd) throw new Error("預演費用接近上限，停止預演");
      }
      const separated = options.fields
        ? (options.brand ? separateThreadsPrompt(prompt, options.fields, options.brand) : separateThreadsPrompt(prompt, options.fields))
        : null;
      let system: TextModelSystem | undefined;
      if (options.system) {
        system = options.brand && typeof options.system === "string"
          ? buildThreadsBrandSystem(options.brand, options.system)
          : options.system;
      } else {
        system = separated?.system || (options.brand ? buildThreadsBrandSystem(options.brand, "") : undefined);
      }
      const user = separated?.user || prompt;
      try {
        const result = options.once
          ? await callConfiguredTextModelOnceWithUsage(user, undefined, system)
          : await callConfiguredTextModelWithUsage(user, undefined, system);
        usageCalls.push(...result.calls.map((usage) => ({ ...usage, kind })));
        return result.text;
      } catch (error) {
        if (error instanceof MeteredTextModelError) usageCalls.push(...error.calls.map((usage) => ({ ...usage, kind })));
        throw error;
      }
    };
}

type RecentThreadsRun = { selection_attempts?: unknown; qa_json?: Record<string, unknown> | null };

async function selectTopic(brand: ThreadsBrand, now: Date, history: RecentThreadsRun[], call: MeteredThreadsCall): Promise<{ topic: TopicRow | null; selection: Selection | null; attempts: Record<string, unknown>[] }> {
  const rejected = recentlyRejectedTopicIds(history, now);
  const topics = await pipelineDb<TopicRow[]>("topic_ledger", `brand=eq.${brand}&status=eq.available&select=id,summary&order=created_at.desc`);
  const candidates = topics.filter((topic) => !rejected.has(topic.id))
    .map((topic) => ({ id: topic.id, summary: buildThreadsSceneSummary(topic.summary) }))
    .filter((topic) => Boolean(topic.summary));
  if (!candidates.length) return { topic: null, selection: null, attempts: [] };
  try {
    const { chosen, attempts } = await selectTopicAcrossBatches(
      brand,
      candidates,
      now.toISOString(),
      async (_batch, prompt) => parseObject(await call(prompt.user, "selection", { system: prompt.system, brand })),
    );
    return {
      topic: chosen?.topic || null,
      selection: chosen ? { answers: chosen.answers, structureType: chosen.structureType, hookId: chosen.hookId, reason: chosen.reason } : null,
      attempts,
    };
  } catch (error) { throw new Error(`選題判斷失敗：${safeError(error)}`); }
}

function countCharacters(text: string): number { return Array.from(text.trim()).length; }
function applyOpeningReviewChecks(review: ReturnType<typeof parseContentReview>, openingArm?: OpeningArm) {
  if (!openingArm || !review.openingChecks) return review;
  const issues = threadsOpeningReviewIssues(review.openingChecks);
  if (!issues.length) return review;
  return { ...review, pass: false, openingReviewIssues: issues, fix: [review.fix, ...issues].filter(Boolean).join("；") };
}
async function extractPost(text: string, basePrompt: string, modelCall: (prompt: string) => Promise<string> = callConfiguredTextModel): Promise<{ post: string; exampleAnswers: boolean[]; readerAction: string }> {
  let result: Record<string, unknown>;
  try {
    result = parseObject(text);
  } catch {
    result = parseObject(await modelCall(buildThreadsJsonRepairPrompt({ basePrompt, response: text.slice(0, 4000) })));
  }
  const post = String(result.post || "").trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "").trim();
  const exampleAnswers = Array.isArray(result.exampleAnswers) ? result.exampleAnswers.slice(0, 3).map(jsonFlag) : [];
  return { post, exampleAnswers, readerAction: String(result.readerAction || "").trim() };
}

function threadsQualityReasons(post: { post: string; exampleAnswers: boolean[]; readerAction: string }, brand: ThreadsBrand, source = "", hookId?: ThreadsHookId): string[] {
  const erick = checkErickRules(post.post, brand).hits;
  const length = countCharacters(post.post);
  const hardChecks = checkThreadsV2HardRules(post.post, erick, hookId);
  const formatHit = /[—―─━–]|^\s*#{1,6}\s|\*\*/mu.test(post.post);
  const publishCheck = inspectForPublish(post.post, brand, "warm");
  return [
    ...hardChecks.hits.map((hit) => hit.startsWith("erick_rule:") ? hit : `硬性檢查：${hit}`),
    ...findUnsupportedFactStatements(post.post, source, "threads").map((sentence) => `F1 程式事實檢查：題目沒有提供這項數字或統計，需刪除或改成讀者處境。原句：「${sentence}」`),
    ...(threadsLengthRewriteReason(length) ? [threadsLengthRewriteReason(length) as string] : []),
    ...(post.exampleAnswers.length !== 3 || !post.exampleAnswers.every(Boolean) ? ["例子三問有未通過或未回答的題目"] : []),
    ...(!post.readerAction ? ["讀者看完能做什麼自評無法回答，需提供明確動作"] : []),
    ...(hardChecks.challengeReaderExclusionSentences.length
      ? hardChecks.challengeReaderExclusionSentences.map((sentence) => `challenge 鉤子不可排除目標讀者，原句：「${sentence}」`)
      : []),
    ...threadsStyleRewriteReasons(post.post, erick),
    ...(formatHit ? ["正文含破折號或 Markdown 格式符號，改用純文字標點"] : []),
    ...(!publishCheck.passed ? [`品牌紅線未通過：${publishCheck.violatedWords.slice(0, 5).join("、")}`] : []),
  ].filter((reason, index, all) => all.indexOf(reason) === index);
}

async function writePost(brand: ThreadsBrand, sceneSummary: string, structureType: ThreadsStructureId, hookId: ThreadsHookId, call: MeteredThreadsCall, openingArm?: OpeningArm) {
  const basePrompt = buildThreadsWritingPrompt({ brand, sceneSummary, structureType, hookId, ...(openingArm ? { openingArm } : {}) });
  const fields: Array<[string, string]> = [["題目場面摘要", sceneSummary]];
  const writeCall = (prompt: string, kind: ThreadsCallKind, extra: Array<[string, string]> = []) =>
    call(prompt, kind, { fields: [...fields, ...extra], brand });
  const extract = (text: string) => extractPost(text, basePrompt, (prompt) => writeCall(prompt, "json_repair", [["原回覆", text.slice(0, 4000)]]));
  const rawFirst = await extract(await writeCall(basePrompt, "writing"));
  const prepared = await prepareThreadsFirstDraft(rawFirst,
    (post) => [...threadsQualityReasons(post, brand, sceneSummary, hookId), ...(openingArm && openingLineIssue(post.post, openingArm) ? [openingLineIssue(post.post, openingArm)!] : [])],
    async (post, reasons) => {
      const reason = reasons.join("；");
      return extract(await writeCall(buildThreadsRewritePrompt({ basePrompt, draft: post.post, reason }), "rewrite", [["上一版正文", post.post], ["檢查原因", reason]]));
    });
  const { firstReasons, originalReasons } = { firstReasons: prepared.reasons, originalReasons: prepared.originalReasons };
  let final = prepared.final;
  let rewriteCount = prepared.rewriteAttempted ? 1 : 0;
  const initialFormatRewriteAttempted = prepared.rewriteAttempted;

  let extraFormatRewriteCount = 0;
  let contentRewriteCount = 0;
  const reviewResult = await reviewWithRewrites({
    post: final,
    maxRewrites: Math.max(0, 2 - rewriteCount),
    hardCheck: (post) => [...threadsQualityReasons(post, brand, sceneSummary, hookId), ...(openingArm && openingLineIssue(post.post, openingArm) ? [openingLineIssue(post.post, openingArm)!] : [])],
    review: async (post, hardIssues) => {
      try {
        const prompt = buildContentReviewPrompt({
          platform: "threads", brand, source: sceneSummary, post: post.post,
          contrastCount: countComparisonPhrases(post.post), hardIssues, openingArm,
        });
        const parsedReview = parseContentReview(await call(prompt, "review", { once: true, fields: [
          ["題目場面摘要", sceneSummary], ["正文", post.post],
          ["程式檢查", hardIssues.map((issue) => "- " + issue).join("\n")],
          ["計數", `已由程式計數：${countComparisonPhrases(post.post)} 次`],
        ] }), "threads");
        return applyOpeningReviewChecks(
          validateA3Evidence(validateFactReviewEvidence(parsedReview, post.post, sceneSummary, "threads"), sceneSummary, "threads"),
          openingArm,
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gu, "[已遮蔽]").replace(/AIzaSy[A-Za-z0-9_-]{8,}/gu, "[已遮蔽]").slice(0, 180) : "未知錯誤";
        return parseContentReview(JSON.stringify({ pass: false, failedRuleIds: [], review_error: reason, fix: `審稿模型呼叫失敗，需人工檢查：${reason}` }), "threads");
      }
    },
    rewrite: async ({ post, review, hardIssues, mode }) => {
      const prompt = mode === "format"
        ? buildThreadsRewritePrompt({ basePrompt, draft: post.post, reason: hardIssues.join("；") })
        : buildContentRewritePrompt({ platform: "threads", basePrompt, post: post.post, review, hardIssues });
      if (mode === "format") extraFormatRewriteCount += 1;
      else contentRewriteCount += 1;
      try {
        const next = await extract(await writeCall(prompt, "rewrite", [
          ["上一版正文", post.post], ["程式檢查", hardIssues.map((issue) => "- " + issue).join("\n")], ["審稿方向", review.fix],
        ]));
        return { ...next, post: normalizeThreadsFormatting(next.post) };
      } catch {
        return post;
      }
    },
  });
  final = reviewResult.post;
  rewriteCount += reviewResult.rewriteCount;
  const reviewPass = reviewResult.reviewPass;
  const reviewFailedRuleIds = reviewResult.reviewFailedRuleIds;
  const finalReviewPass = reviewResult.finalReviewPass;
  const finalFailedRuleIds = reviewResult.finalFailedRuleIds;
  const reviewFix = reviewResult.finalReview.fix;
  const contentRewriteAttempted = contentRewriteCount > 0;
  const formatRewriteAttempted = initialFormatRewriteAttempted || extraFormatRewriteCount > 0;
  const finalReasons = [
    ...reviewResult.finalHardIssues,
    ...(reviewResult.finalReview.openingReviewIssues || []),
    ...(reviewResult.finalReview.review_error ? [`review_error：${reviewResult.finalReview.review_error}`] : []),
  ];
  const finalErick = checkErickRules(final.post, brand).hits;
  const erickNotes = erickMinorTitles(finalErick);
  const finalSeverity = classifyFinalReviewSeverity({
    reviewPass: finalReviewPass,
    failedRuleIds: finalFailedRuleIds,
    hardIssues: finalReasons,
    hasMinorIssues: erickNotes.length > 0,
    comparisonCount: countComparisonPhrases(final.post),
  });
  const minorReviewTitles = [...(finalSeverity === "minor" ? minorReviewRuleTitles(finalFailedRuleIds) : []), ...erickNotes];
  const warningChecks = checkThreadsWarnings(final.post);
  const paragraphChecks = checkThreadsParagraphs(final.post);
  const hardChecks = checkThreadsV2HardRules(final.post, finalErick);
  const charCount = countCharacters(final.post);
  if (!final.post || charCount > 500) throw new Error(`Threads 正文長度 ${charCount}，需大於 0 且不超過 500 字`);
  const publishCheck = inspectForPublish(final.post, brand, "warm");
  if (!publishCheck.passed) throw new Error(`品牌紅線未通過：${publishCheck.violatedWords.slice(0, 5).join("、")}`);
  const contentReviewHits = finalFailedRuleIds.map((id) => {
    const rule = WRITING_RULES.find((item) => item.id === id);
    const syntheticTitle = id === "F1" ? "事實與題目一致" : id === "COMP" ? "全篇對比句上限" : "未知規則";
    return `最終內容審稿 ${id}｜${rule?.title || syntheticTitle}：${reviewFix}`;
  });
  return {
    post: final.post,
    exampleAnswers: final.exampleAnswers,
    reviewHistory: reviewResult.reviewHistory,
    qa: {
      ...erickRuleMetadata(checkErickRules(prepared.first.post, brand).hits, finalErick),
      final_hard_issues: finalReasons,
      writing_rules_version: WRITING_RULES_VERSION,
      threads_method_version: THREADS_METHOD_VERSION,
      review_pass: reviewPass,
      review_error: reviewResult.finalReview.review_error || reviewResult.initialReview.review_error || null,
      opening_review_checks: reviewResult.finalReview.openingChecks || null,
      opening_review_issues: reviewResult.finalReview.openingReviewIssues || [],
      opening_review_excluded: (reviewResult.finalReview.openingReviewIssues || []).length > 0,
      review_failed_rule_ids: reviewFailedRuleIds,
      final_review_pass: finalReviewPass,
      final_failed_rule_ids: finalFailedRuleIds,
      review_skipped_rule_ids: reviewResult.initialReview.skippedRuleIds || [],
      final_skipped_rule_ids: reviewResult.finalReview.skippedRuleIds || [],
      final_severity: finalSeverity,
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
      first_draft_rejection_counts: countRejectionReasons(originalReasons),
      needs_manual_review: finalSeverity === "major",
      manual_review_hits: finalSeverity === "major" ? [...finalReasons, ...contentReviewHits] : [],
      minor_review_titles: minorReviewTitles,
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
export async function previewThreadsDraft(input: { brand: ThreadsBrand; sceneSummary: string; openingArm?: OpeningArm; selection?: { structureType: ThreadsStructureId; hookId: ThreadsHookId }; budgetUsd?: number; onUsage?: (usage: ThreadsUsageCall[]) => void }): Promise<{ post: string; structureType: ThreadsStructureId; hookId: ThreadsHookId; qa: Record<string, any>; reviewHistory: Array<Record<string, any>> }> {
  const sceneSummary = buildThreadsSceneSummary(input.sceneSummary);
  if (!sceneSummary) throw new Error("題目場面摘要為空");
  const usageCalls: ThreadsUsageCall[] = [];
  const call = createMeteredThreadsCall(usageCalls, input.budgetUsd);
  try {
  const topics = [{ id: "preview", summary: sceneSummary }];
  let chosen = input.selection;
  if (!chosen) {
    const prompt = buildBatchSelectionPrompt(input.brand, [{ number: 1, summary: sceneSummary }]);
    const decision = parseBatchSelection(parseObject(await call(prompt.user, "selection", { system: prompt.system, brand: input.brand })), topics, new Date().toISOString());
    if (!decision.chosen) throw new Error("題目未通過選題三問或型別鉤子檢查");
    chosen = decision.chosen;
  }
  const written = await writePost(input.brand, sceneSummary, chosen.structureType, chosen.hookId, call, input.openingArm);
  return { ...written, qa: { ...written.qa, model_usage: summarizeThreadsUsage(usageCalls) }, structureType: chosen.structureType, hookId: chosen.hookId };
  } finally { input.onUsage?.(usageCalls); }
}

async function updateRun(id: string, fields: Record<string, unknown>, status?: string, extraQuery = "") {
  await pipelineDb("threads_direct_daily_runs", `id=eq.${encodeURIComponent(id)}${status ? `&generation_status=eq.${encodeURIComponent(status)}` : ""}${extraQuery}`, {
    method: "PATCH", body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
}

async function updateRunIf(id: string, fields: Record<string, unknown>, condition: string): Promise<boolean> {
  const rows = await pipelineDb<unknown[]>(`threads_direct_daily_runs`, `id=eq.${encodeURIComponent(id)}&${condition}`, {
    method: "PATCH", body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
  return rows.length === 1;
}

async function holdReviewQueue(queueId: string, error: string, now: Date): Promise<boolean> {
  const current = await pipelineDb<Array<{ status: string; error: string | null }>>("social_publish_queue", `id=eq.${encodeURIComponent(queueId)}&select=status,error&limit=1`);
  if (!current[0]) return false;
  if (current[0].status === "cancelled") return true;
  if (current[0].status !== "pending") return false;
  const rows = await pipelineDb<unknown[]>("social_publish_queue", `id=eq.${encodeURIComponent(queueId)}&status=eq.pending`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelled", error, updated_at: now.toISOString() }),
  });
  return rows.length === 1;
}

async function holdReviewQueueIfUnapproved(runId: string, queueId: string, error: string, now: Date): Promise<boolean> {
  const runs = await pipelineDb<Array<{ review_status: string }>>("threads_direct_daily_runs", `id=eq.${encodeURIComponent(runId)}&select=review_status&limit=1`);
  if (["approved", "blocked"].includes(runs[0]?.review_status || "")) return true;
  return holdReviewQueue(queueId, error, now);
}

async function resumeHeldReviewQueue(runId: string, queueId: string, expectedTokenHash: string, now: Date): Promise<boolean> {
  const runs = await pipelineDb<Array<{ review_status: string; review_token_hash: string | null }>>(
    "threads_direct_daily_runs", `id=eq.${encodeURIComponent(runId)}&select=review_status,review_token_hash&limit=1`,
  );
  const current = runs[0];
  if (!current || !["awaiting", "revised"].includes(current.review_status) || current.review_token_hash !== expectedTokenHash) return false;
  const rows = await pipelineDb<unknown[]>("social_publish_queue", `id=eq.${encodeURIComponent(queueId)}&status=eq.cancelled`, {
    method: "PATCH", body: JSON.stringify({ status: "pending", error: null, updated_at: now.toISOString() }),
  });
  return rows.length === 1;
}

function isMajorReviewQa(qa: Record<string, unknown> | null | undefined): boolean {
  return qa?.final_severity === "major" || qa?.needs_manual_review === true;
}

type ReviewDeliveryQueueRow = {
  id: string;
  brand: ThreadsBrand;
  status: string;
  scheduled_at: string | null;
  content: string | null;
  error: string | null;
  experiment_json: Record<string, unknown> | null;
};

type ReviewDeliveryRunRow = {
  id: string;
  queue_id: string;
  brand: ThreadsBrand;
  posting_date: string;
  structure_type: string | null;
  original_content: string | null;
  final_content: string | null;
  qa_json: Record<string, unknown> | null;
  review_status: string;
  error_reason: string | null;
  notified_at?: string | null;
  created_at?: string | null;
};

class NotificationStateUnknownError extends Error {
  readonly unknownDelivery = true;
  readonly stateUnknown = true;
  constructor(message: string) { super(message); this.name = "NotificationStateUnknownError"; }
}

async function findNextReviewSlot(brand: ThreadsBrand, now: Date): Promise<{ date: string; scheduledAt: string } | null> {
  const firstDate = nextTaipeiDate(now);
  const [year, month, day] = firstDate.split("-").map(Number);
  const rangeStart = new Date(Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1000).toISOString();
  const rangeEnd = new Date(Date.UTC(year, month - 1, day) + 31 * DAY_MS - 8 * 60 * 60 * 1000).toISOString();
  const [queueRows, runRows] = await Promise.all([
    pipelineDb<Array<{ scheduled_at: string | null }>>("social_publish_queue", `brand=eq.${brand}&platform=eq.threads&status=neq.cancelled&scheduled_at=gte.${encodeURIComponent(rangeStart)}&scheduled_at=lt.${encodeURIComponent(rangeEnd)}&select=scheduled_at&limit=100`),
    pipelineDb<Array<{ posting_date: string }>>("threads_direct_daily_runs", `brand=eq.${brand}&posting_date=gte.${firstDate}&select=posting_date&limit=100`),
  ]);
  const occupied = [
    ...queueRows.map((row) => row.scheduled_at).filter((value): value is string => Boolean(value)).map((value) => taipeiDate(new Date(value))),
    ...runRows.map((row) => row.posting_date),
  ];
  return nextThreadsNotificationSlot(brand, now, occupied);
}

async function retryFailedReviewDelivery(run: ReviewDeliveryRunRow, formBaseUrl: string, now: Date, sameNight = false): Promise<{ ok: boolean; error?: string }> {
  const queueRows = await pipelineDb<ReviewDeliveryQueueRow[]>("social_publish_queue", `id=eq.${encodeURIComponent(run.queue_id)}&select=id,brand,status,scheduled_at,content,error,experiment_json&limit=1`);
  const queue = queueRows[0];
  if (!queue) {
    const error = "補送通知失敗：找不到 Threads 排程列";
    await updateRunIf(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: `${DELIVERY_RETRY_EXHAUSTED_MARKER}：${error}` }, "review_status=eq.delivery_failed&review_token_hash=is.null");
    return { ok: false, error };
  }
  if (["sent", "sending"].includes(queue.status)) {
    const error = "補送通知略過：Threads 已發出或正在發出";
    await updateRunIf(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: `${DELIVERY_RETRY_EXHAUSTED_MARKER}：${error}` }, "review_status=eq.delivery_failed&review_token_hash=is.null");
    return { ok: false, error };
  }
  if (!["pending", "cancelled"].includes(queue.status)) {
    const error = `補送通知略過：排程狀態 ${queue.status} 不在安全可補送範圍`;
    await updateRunIf(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: `${DELIVERY_RETRY_EXHAUSTED_MARKER}：${error}` }, "review_status=eq.delivery_failed&review_token_hash=is.null");
    return { ok: false, error };
  }
  if (queue.status === "cancelled" && !String(queue.error || "").includes(DELIVERY_SYSTEM_HOLD_MARKER)) {
    const error = "補送通知略過：這筆排程不是系統保留列，避免復活人工取消";
    await updateRunIf(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: `${DELIVERY_RETRY_EXHAUSTED_MARKER}：${error}` }, "review_status=eq.delivery_failed&review_token_hash=is.null");
    return { ok: false, error };
  }

  if (queue.status === "pending" && !await holdReviewQueue(queue.id, `${DELIVERY_SYSTEM_HOLD_MARKER}：通知補送中`, now)) {
    const error = "補送通知略過：排程狀態已變更，未自動發出";
    return { ok: false, error };
  }

  let scheduledAt = queue.scheduled_at;
  let postingDate = String(run.posting_date || "");
  if (!scheduledAt || Date.parse(scheduledAt) <= now.getTime()) {
    if (sameNight) return { ok: false, error: "同晚補送時段已過，保留到下一晚重送" };
    const next = await findNextReviewSlot(queue.brand, now);
    if (!next) {
      const error = "通知失敗且沒有同品牌可用補發時段，已取消";
      await updateRunIf(run.id, { review_status: "delivery_failed", review_token_hash: null, error_reason: `${DELIVERY_RETRY_EXHAUSTED_MARKER}：${error}` }, "review_status=eq.delivery_failed&review_token_hash=is.null");
      return { ok: false, error };
    }
    scheduledAt = next.scheduledAt;
    postingDate = next.date;
    const rescheduled = await pipelineDb<unknown[]>("social_publish_queue", `id=eq.${encodeURIComponent(queue.id)}&status=eq.cancelled`, {
      method: "PATCH", body: JSON.stringify({ scheduled_at: scheduledAt, error: `${DELIVERY_SYSTEM_HOLD_MARKER}：通知補送中`, updated_at: now.toISOString() }),
    });
    if (rescheduled.length !== 1) return { ok: false, error: "補送通知略過：排程時段更新競態，未自動發出" };
  } else if (queue.status === "cancelled") {
    // 先維持 cancelled，只有通知成功後才恢復 pending，避免未審稿內容被 runner 撿走。
  }

  const rawToken = randomBytes(24).toString("base64url");
  const claimed = await updateRunIf(run.id, {
    review_status: "awaiting", review_token_hash: hashToken(rawToken), notified_at: null,
    ...(postingDate && postingDate !== run.posting_date ? { posting_date: postingDate } : {}),
    error_reason: "通知重送中",
  }, "or=(review_status.eq.delivery_failed,review_status.eq.awaiting)&notified_at=is.null");
  if (!claimed) return { ok: false, error: "補送通知略過：審稿狀態已變更，未自動發出" };
  try {
    await notifyReview({
      id: run.id, queue_id: queue.id, brand: queue.brand, structure_type: String(run.structure_type || ""),
      original_content: String(run.final_content || run.original_content || queue.content || ""),
      needs_manual_review: run.qa_json?.needs_manual_review === true,
      manual_review_hits: Array.isArray(run.qa_json?.manual_review_hits) ? run.qa_json.manual_review_hits : [],
      minor_review_titles: Array.isArray(run.qa_json?.minor_review_titles) ? run.qa_json.minor_review_titles : [],
      review_warning: isMajorReviewQa(run.qa_json),
      scheduled_at: scheduledAt,
      resend: true,
    }, formBaseUrl, rawToken);
    try {
    if (queue.experiment_json?.rewrite_blocked === true || isMajorReviewQa(run.qa_json)) return { ok: true };
      const resumed = await resumeHeldReviewQueue(run.id, queue.id, hashToken(rawToken), now);
      if (!resumed) return { ok: false, error: "通知已送出，但排程仍保留人工處理（狀態已變更）" };
    } catch (resumeError) {
      const reason = `通知已送出，但恢復排程失敗，結果不明：${telegramErrorReason(resumeError)}`;
      await updateRunIf(run.id, { review_status: "awaiting", error_reason: `${DELIVERY_UNKNOWN_MARKER}：${reason}` }, `review_status=eq.awaiting&review_token_hash=eq.${encodeURIComponent(hashToken(rawToken))}`);
      return { ok: false, error: reason };
    }
    return { ok: true };
  } catch (error) {
    const reason = telegramErrorReason(error);
    const unknown = telegramDeliveryUnknown(error) || notificationStateUnknown(error);
    const nextAttempt = deliveryRetryCount(run.error_reason) + 1;
    const retryMarker = nextAttempt >= 3
      ? DELIVERY_RETRY_EXHAUSTED_MARKER
      : `${DELIVERY_RETRY_ATTEMPT_MARKER}；通知重送第${nextAttempt}晚失敗`;
    const stateReason = unknown
      ? `${DELIVERY_UNKNOWN_MARKER}：${retryMarker}：${reason}`
      : `${DELIVERY_SYSTEM_HOLD_MARKER}：${retryMarker}：${reason}`;
    await updateRunIf(run.id, {
      review_status: unknown ? "awaiting" : "delivery_failed",
      ...(unknown || nextAttempt < 3 ? {} : { review_token_hash: null }),
      error_reason: stateReason,
    }, `id=eq.${encodeURIComponent(run.id)}&notified_at=is.null`);
    return { ok: false, error: reason };
  }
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

async function notifyReview(row: { id: string; queue_id: string; brand: ThreadsBrand; structure_type: string; original_content: string; needs_manual_review?: boolean; manual_review_hits?: string[]; minor_review_titles?: string[]; review_warning?: boolean; scheduled_at?: string | null; resend?: boolean }, formBaseUrl: string, rawToken: string): Promise<void> {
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
  const scheduledText = row.scheduled_at && Number.isFinite(Date.parse(row.scheduled_at))
    ? new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(row.scheduled_at))
    : "未排定";
  const message = [
    ...(row.resend ? ["重送通知，請用這一則的連結，前一則已失效"] : []),
    `Threads 隔日稿｜${brandName}`,
    `品牌：${brandName}`,
    `結構型：${row.structure_type}`,
    `發文時間：${scheduledText}`,
    ...(row.review_warning ? ["審稿有疑慮，要你按通過才會發"] : []),
    ...(row.needs_manual_review ? ["⚠️ 需人工看", ...(row.manual_review_hits || []).map((hit) => `- ${hit}`)] : []),
    "全文：",
    row.original_content,
    ...(row.minor_review_titles?.length ? ["可再改：" + row.minor_review_titles.join("、")] : []),
    "選擇：通過／擋下／修改後通過／退回重寫",
    `n8n Form：${link.toString()}`,
  ].join("\n");
  await sendTelegramMessage({ token, chatId, message });
  try {
    const updated = await pipelineDb<unknown[]>("threads_direct_daily_runs", `id=eq.${encodeURIComponent(row.id)}&review_status=eq.awaiting&review_token_hash=eq.${encodeURIComponent(hashToken(linkToken))}`, {
      method: "PATCH", body: JSON.stringify({ notified_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
    });
    if (updated.length !== 1) throw new NotificationStateUnknownError("通知已送出，但審稿狀態已變更，結果不明");
  } catch (error) {
    if (error instanceof NotificationStateUnknownError) throw error;
    throw new NotificationStateUnknownError(`通知已送出，但寫入通知狀態失敗：${telegramErrorReason(error)}`);
  }
}

type ThreadsRevisionClaim = {
  run_id: string;
  queue_id: string;
  brand: ThreadsBrand;
  topic_summary: string;
  structure_type: ThreadsStructureId;
  original_content: string;
  previous_content: string;
  review_status: string;
  review_feedback: Array<{ at?: string; text?: string }>;
  qa_json: Record<string, any>;
  experiment_json: Record<string, any>;
  scheduled_at: string;
  schedule_delayed: boolean;
  queue_was_pending: boolean;
  revise_count: number;
};

async function rewriteThreadsFromFeedback(claim: ThreadsRevisionClaim, feedback: string): Promise<ThreadsRevisionDraft & { modelCalls: TextModelCallUsage[]; estimatedCostUsd: number | null }> {
  const sceneSummary = buildThreadsSceneSummary(claim.topic_summary || "");
  if (!sceneSummary) throw new Error("原題目摘要不存在，無法安全重寫");
  const feedbackHistory = buildThreadsRevisionFeedbackHistory(claim.review_feedback, feedback);
  const feedbackText = feedbackHistory.join("\n");
  const topicChangeRequested = feedbackRequestsTopicChange(feedbackHistory);
  const factSource = buildThreadsRevisionFactSource(sceneSummary, feedbackHistory);
  const structureType = THREADS_STRUCTURE_IDS.find((id) => id === claim.structure_type);
  const hookCandidate = claim.qa_json?.hook_id || claim.experiment_json?.threads_hook_id;
  const hookId = THREADS_HOOK_IDS.find((id) => id === hookCandidate);
  if (!structureType || !hookId) throw new Error("原產稿結構或鉤子資料不完整，無法安全重寫");

  const openingArm = claim.experiment_json?.variable === "opening_line" && isOpeningArm(claim.experiment_json?.arm) ? claim.experiment_json.arm : undefined;
  const basePrompt = buildThreadsWritingPrompt({ brand: claim.brand, sceneSummary: factSource, structureType, hookId, ...(openingArm ? { openingArm } : {}) });
  const modelCalls: TextModelCallUsage[] = [];
  const callText = async (prompt: string): Promise<string> => {
    try {
      const result = await callConfiguredTextModelWithUsage(prompt, undefined, buildThreadsBrandSystem(claim.brand, ""));
      modelCalls.push(...result.calls);
      return result.text;
    } catch (error) {
      if (error instanceof MeteredTextModelError) modelCalls.push(...error.calls);
      throw error;
    }
  };
  const callReview = async (prompt: string): Promise<string> => {
    try {
      const result = await callConfiguredTextModelOnceWithUsage(prompt, undefined, buildThreadsBrandSystem(claim.brand, ""));
      modelCalls.push(...result.calls);
      return result.text;
    } catch (error) {
      if (error instanceof MeteredTextModelError) modelCalls.push(...error.calls);
      throw error;
    }
  };

  try {
  const firstPrompt = buildThreadsFeedbackRewritePrompt(basePrompt, claim.previous_content, feedbackText);
  const first = await extractPost(await callText(firstPrompt), basePrompt, callText);
  let extraRewriteCount = 0;
  const reviewResult = await reviewWithRewrites({
    post: first,
    maxRewrites: 1,
    hardCheck: (post) => [...threadsQualityReasons(post, claim.brand, factSource, hookId), ...(openingArm && openingLineIssue(post.post, openingArm) ? [openingLineIssue(post.post, openingArm)!] : [])],
    review: async (post, hardIssues) => {
      try {
        const prompt = buildThreadsFeedbackReviewPrompt(buildContentReviewPrompt({
          platform: "threads", brand: claim.brand, source: factSource, post: post.post,
          contrastCount: countComparisonPhrases(post.post), hardIssues, openingArm,
        }), feedbackText);
        return applyOpeningReviewChecks(
          validateA3Evidence(validateFactReviewEvidence(parseContentReview(await callReview(prompt), "threads"), post.post, factSource, "threads"), factSource, "threads"),
          openingArm,
        );
      } catch (error) {
        const reason = safeError(error);
        return parseContentReview(JSON.stringify({
          pass: false, failedRuleIds: [], review_error: reason,
          fix: `審稿模型呼叫失敗，需人工檢查：${reason}`,
        }), "threads");
      }
    },
    rewrite: async ({ post, review, hardIssues, mode }) => {
      const baseRewritePrompt = mode === "format"
        ? buildThreadsRewritePrompt({ basePrompt, draft: post.post, reason: hardIssues.join("；") })
        : buildContentRewritePrompt({ platform: "threads", basePrompt, post: post.post, review, hardIssues });
      extraRewriteCount += 1;
      return extractPost(await callText(buildThreadsFeedbackRewritePrompt(baseRewritePrompt, post.post, feedbackText)), basePrompt, callText);
    },
  });
  const final = reviewResult.post;
  const hardChecks = threadsQualityReasons(final, claim.brand, factSource, hookId);
  const industryMissingReason = missingThreadsIndustryFeedbackReason(factSource, feedbackHistory);
  const industryMissing = Boolean(industryMissingReason);
  const finalFailedRuleIds = industryMissing && !reviewResult.finalFailedRuleIds.includes("REVISION_FEEDBACK")
    ? [...reviewResult.finalFailedRuleIds, "REVISION_FEEDBACK"]
    : reviewResult.finalFailedRuleIds;
  const finalErick = checkErickRules(final.post, claim.brand).hits;
  const erickNotes = erickMinorTitles(finalErick);
  const severity = classifyFinalReviewSeverity({
    hasMinorIssues: erickNotes.length > 0,
    reviewPass: reviewResult.finalReviewPass,
    failedRuleIds: finalFailedRuleIds,
    hardIssues: [...reviewResult.finalHardIssues, ...(industryMissingReason ? [industryMissingReason] : [])],
    comparisonCount: countComparisonPhrases(final.post),
  });
  const feedbackComplianceFailed = industryMissing || finalFailedRuleIds.includes("REVISION_FEEDBACK");
  const publishCheck = inspectForPublish(final.post, claim.brand, "warm");
  const finalSeverity = finalizeThreadsRevisionSeverity(severity, publishCheck.passed, finalFailedRuleIds);
  const finalHardIssues = [
    ...reviewResult.finalHardIssues,
    ...(reviewResult.finalReview.review_error ? [`review_error：${reviewResult.finalReview.review_error}`] : []),
    ...(industryMissingReason ? [industryMissingReason] : []),
    ...(!publishCheck.passed ? [`品牌紅線未通過：${publishCheck.violatedWords.slice(0, 5).join("、")}`] : []),
    ...(feedbackComplianceFailed ? [`重寫後仍未落實 Erick 的修改意見：${feedbackText}`] : []),
  ];
  const callsCostKnown = modelCalls.every((call) => call.estimatedCostUsd !== null);
  const estimatedCostUsd = callsCostKnown
    ? Number(modelCalls.reduce((sum, call) => sum + (call.estimatedCostUsd || 0), 0).toFixed(8)) : null;
  const qa: Record<string, unknown> = {
    ...buildThreadsRevisionMetadata(claim, erickRuleMetadata(checkErickRules(first.post, claim.brand).hits, finalErick)),
    minor_review_titles: [...(finalSeverity === "minor" ? minorReviewRuleTitles(finalFailedRuleIds) : []), ...erickNotes],
    final_severity: finalSeverity,
    review_pass: reviewResult.reviewPass,
    final_review_pass: reviewResult.finalReviewPass,
    review_error: reviewResult.finalReview.review_error || reviewResult.initialReview.review_error || null,
    review_failed_rule_ids: reviewResult.reviewFailedRuleIds,
    final_failed_rule_ids: finalFailedRuleIds,
    final_hard_issues: finalHardIssues,
    feedback_compliance_pass: !feedbackComplianceFailed,
    comparison_phrase_count: countComparisonPhrases(final.post),
    rewrite_count: reviewResult.rewriteCount,
    format_rewrite_attempted: extraRewriteCount > 0,
    revised_from_feedback: true,
    topic_change_requested: topicChangeRequested,
    model_calls: modelCalls,
    model_call_count: modelCalls.length,
    estimated_cost_usd: estimatedCostUsd,
    estimated_cost_complete: callsCostKnown,
    char_count: countCharacters(final.post),
    hard_check_reasons: hardChecks,
    review_history: reviewResult.reviewHistory.map((item) => ({
      pass: item.review.pass,
      failed_rule_ids: item.review.failedRuleIds,
      skipped_rule_ids: item.review.skippedRuleIds || [],
      hard_issues: item.hardIssues,
    })),
  };
  return { content: final.post, severity: finalSeverity, qa, modelCalls, estimatedCostUsd };
  } catch (error) {
    const callsCostKnown = modelCalls.every((call) => call.estimatedCostUsd !== null);
    const estimatedCostUsd = callsCostKnown
      ? Number(modelCalls.reduce((sum, call) => sum + (call.estimatedCostUsd || 0), 0).toFixed(8)) : null;
    return {
      content: "", severity: "major",
      qa: { final_severity: "major", failure_reason: safeError(error), final_hard_issues: [safeError(error)], model_calls: modelCalls, model_call_count: modelCalls.length, estimated_cost_usd: estimatedCostUsd, estimated_cost_complete: callsCostKnown },
      modelCalls, estimatedCostUsd,
    };
  }
}

/** No-side-effect draft preview for regression checks; it never reads or writes the queue or sends Telegram. */
export async function previewThreadsFeedbackRewrite(input: {
  brand: ThreadsBrand; topicSummary: string; structureType: ThreadsStructureId; hookId: ThreadsHookId;
  previousContent: string; feedback: string; feedbackHistory?: string[];
}): Promise<ThreadsRevisionDraft & { modelCalls: TextModelCallUsage[]; estimatedCostUsd: number | null }> {
  return rewriteThreadsFromFeedback({
    run_id: "dry-run", queue_id: "00000000-0000-4000-8000-000000000000", brand: input.brand,
    topic_summary: input.topicSummary, structure_type: input.structureType,
    original_content: input.previousContent, previous_content: input.previousContent,
    review_status: "awaiting", review_feedback: (input.feedbackHistory || []).map((text, index) => ({ at: String(index), text })),
    qa_json: { hook_id: input.hookId }, experiment_json: {},
    scheduled_at: new Date().toISOString(), schedule_delayed: false, queue_was_pending: false, revise_count: 1,
  }, input.feedback);
}

export async function generateThreadsForTomorrow(now = new Date(), force = false): Promise<{ postingDate: string; generated: string[]; noTopic: string[]; skipped: string[]; failed: Array<{ brand: ThreadsBrand; error: string }>; notified: string[] }> {
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const clock = formatter.format(now);
  if (!force && clock < "21:30") throw new Error("每日產稿只在台北時間 21:30 之後執行");
  const reviewEnabled = String(process.env.THREADS_REVIEW_ENABLED || "true").trim().toLowerCase() !== "false";
  const formBaseUrl = process.env.N8N_THREADS_REVIEW_FORM_URL || "";
  if (reviewEnabled && (!formBaseUrl || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID)) throw new Error("把關已開啟，但 n8n Form 或 Telegram 尚未設定；停止建立待發排程");

  const postingDate = nextTaipeiDate(now);
  const runStartedAt = now.toISOString();
  const result = { postingDate, generated: [] as string[], noTopic: [] as string[], skipped: [] as string[], failed: [] as Array<{ brand: ThreadsBrand; error: string }>, notified: [] as string[] };
  if (reviewEnabled) {
    let failedRuns: ReviewDeliveryRunRow[] = [];
    try {
      failedRuns = await pipelineDb<ReviewDeliveryRunRow[]>("threads_direct_daily_runs", "generation_status=eq.generated&review_status=in.(delivery_failed,awaiting)&notified_at=is.null&select=id,queue_id,brand,posting_date,structure_type,original_content,final_content,qa_json,review_status,error_reason,notified_at,created_at&order=created_at.asc&limit=1000");
    } catch (error) {
      console.error("[threads-direct] failed to load notification retries:", safeError(error));
    }
    for (const failedRun of failedRuns.filter((row) => isAutomaticThreadsBrand(row.brand) && deliveryRetryEligible(row.error_reason))) {
      try {
        const retried = await retryFailedReviewDelivery(failedRun, formBaseUrl, now);
        if (retried.ok) result.notified.push(failedRun.brand);
        else result.failed.push({ brand: failedRun.brand, error: retried.error || "把關通知重送失敗" });
      } catch (error) {
        const message = `把關通知補送失敗（已保守略過本篇）：${safeError(error)}`;
        result.failed.push({ brand: failedRun.brand, error: message });
        console.error("[threads-direct] retry failed review delivery:", safeError(error));
      }
    }
  }
  for (const brand of AUTOMATIC_THREADS_BRANDS) {
    let activeRunId: string | undefined;
    let activeQueueId: string | undefined;
    const usageCalls: ThreadsUsageCall[] = [];
    const meteredCall = createMeteredThreadsCall(usageCalls);
    try {
      let runs = await pipelineDb<any[]>("threads_direct_daily_runs", `brand=eq.${brand}&posting_date=eq.${postingDate}&select=*`);
      let run = runs[0];
      if (run && run.generation_status === "generated") {
        if (reviewEnabled && run.review_status === "awaiting" && !run.notified_at) {
          const unknownReason = `把關通知${DELIVERY_UNKNOWN_MARKER}，保留排程，需人工確認`;
          try { await holdReviewQueue(String(run.queue_id), unknownReason, now); } catch (error) { console.error("[threads-direct] failed to hold unknown notification queue:", safeError(error)); }
          await updateRunIf(run.id, { error_reason: unknownReason }, "review_status=eq.awaiting");
          result.failed.push({ brand, error: unknownReason });
          result.skipped.push(brand);
          continue;
        }
        result.skipped.push(brand);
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
        const claimed = await pipelineDb<any[]>("threads_direct_daily_runs", `on_conflict=${THREADS_DIRECT_RUN_CONFLICT_TARGET}`, {
          method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: JSON.stringify({ brand, posting_date: postingDate, generation_status: "generating", review_status: "not_required", created_at: now.toISOString(), updated_at: now.toISOString() }),
        });
        run = claimed[0];
        if (!run?.id) { result.skipped.push(brand); continue; }
      }
      activeRunId = String(run.id);

      const history = await pipelineDb<RecentThreadsRun[]>("threads_direct_daily_runs",
        `brand=eq.${brand}&created_at=gte.${encodeURIComponent(new Date(now.getTime() - 7 * DAY_MS).toISOString())}&select=selection_attempts,qa_json&limit=1000`);
      const selected = await selectTopic(brand, now, history, meteredCall);
      if (!selected.topic || !selected.selection) {
        await updateRun(run.id, { generation_status: "no_topic", selection_attempts: selected.attempts, qa_json: { model_usage: summarizeThreadsUsage(usageCalls) }, error_reason: null });
        result.noTopic.push(brand);
        continue;
      }
      const sceneSummary = buildThreadsSceneSummary(selected.topic.summary);
      const opening = await resolveThreadsOpening(brand, threadsScheduledAt(postingDate, brand));
      const written = await writePost(brand, sceneSummary, selected.selection.structureType, selected.selection.hookId, meteredCall, opening?.arm);
      const qa: Record<string, any> = {
        ...written.qa,
        genre: "Threads 直發",
        group: "直發",
        structure_type: selected.selection.structureType,
        hook_id: selected.selection.hookId,
        threads_method_version: THREADS_METHOD_VERSION,
        selection_all_questions_passed: true,
        selection_attempt_count: selected.attempts.length,
      };
      if (opening) qa.opening_experiment = {
        experiment_id: opening.experimentId, variable: "opening_line", arm: opening.arm,
        opening_line_text: firstOpeningLine(written.post),
        experiment_excluded: !!openingLineIssue(written.post, opening.arm) || written.qa.opening_review_excluded === true,
        opening_review_issues: written.qa.opening_review_issues || [],
      };
      qa.model_usage = summarizeThreadsUsage(usageCalls);
      qa.weekly_first_draft_rejection_counts = weeklyRejectionCounts(history, qa.first_draft_rejection_counts || {});
      qa.warning_hit_rates = await getHistoricalHitRates(brand, qa);
      const rawToken = reviewEnabled ? randomBytes(24).toString("base64url") : "";
      const queueId = await rpc<string>("threads_enqueue_direct_post", {
        p_brand: brand, p_posting_date: postingDate, p_scheduled_at: threadsScheduledAt(postingDate, brand),
        p_topic_id: selected.topic.id, p_structure_type: selected.selection.structureType, p_content: written.post,
        p_review_token_hash: reviewEnabled ? hashToken(rawToken) : null, p_review_enabled: reviewEnabled,
        p_selection_attempts: selected.attempts, p_qa_json: qa,
      });
      activeQueueId = queueId;
      result.generated.push(brand);
      if (reviewEnabled) {
        const initialQueue = await pipelineDb<Array<{ status: string; error: string | null }>>("social_publish_queue", `id=eq.${encodeURIComponent(queueId)}&select=status,error&limit=1`);
        const resumeAfterNotification = initialQueue[0]?.status === "pending"
          || String(initialQueue[0]?.error || "").includes(DELIVERY_SYSTEM_HOLD_MARKER);
        if (initialQueue[0]?.status === "cancelled" && !String(initialQueue[0].error || "").includes(DELIVERY_SYSTEM_HOLD_MARKER)) {
          await pipelineDb<unknown[]>("social_publish_queue", `id=eq.${encodeURIComponent(queueId)}&status=eq.cancelled`, {
            method: "PATCH", body: JSON.stringify({ error: `${initialQueue[0].error || ""}${initialQueue[0].error ? "；" : ""}${DELIVERY_SYSTEM_HOLD_MARKER}：保留人工審稿`, updated_at: now.toISOString() }),
          });
        }
        const row = { id: run.id, queue_id: queueId, brand, structure_type: selected.selection.structureType, original_content: written.post, review_warning: isMajorReviewQa(written.qa), needs_manual_review: written.qa.needs_manual_review === true, manual_review_hits: written.qa.manual_review_hits as string[], minor_review_titles: written.qa.minor_review_titles as string[], scheduled_at: threadsScheduledAt(postingDate, brand) };
        try {
          const held = await holdReviewQueue(queueId, `${DELIVERY_SYSTEM_HOLD_MARKER}：等待通知結果`, now);
          if (!held) throw new NotificationStateUnknownError("通知前無法保留排程，結果不明");
          await notifyReview(row, formBaseUrl, rawToken);
          if (shouldResumeThreadsAfterNotification({ notificationOk: true, majorReview: isMajorReviewQa(written.qa), rewriteBlocked: false }) && resumeAfterNotification) {
            try {
              const resumed = await resumeHeldReviewQueue(String(run.id), queueId, hashToken(rawToken), now);
              if (!resumed) throw new NotificationStateUnknownError("通知已送出，但恢復排程狀態不明");
            } catch (resumeError) {
              if (resumeError instanceof NotificationStateUnknownError) throw resumeError;
              throw new NotificationStateUnknownError(`通知已送出，但恢復排程失敗：${telegramErrorReason(resumeError)}`);
            }
          }
          result.notified.push(brand);
        } catch (error) {
          const reason = telegramErrorReason(error);
          let unknown = telegramDeliveryUnknown(error) || notificationStateUnknown(error);
          let errorReason = unknown
            ? `把關通知${DELIVERY_UNKNOWN_MARKER}，保留排程：${reason}`
            : `把關通知${DELIVERY_SYSTEM_HOLD_MARKER}，保留排程等待下一輪補送：${reason}`;
          // 通知失敗一律保留排程，下一輪用新連結補送；不在同一呼叫內恢復 pending。
          try {
            const held = await holdReviewQueueIfUnapproved(String(run.id), queueId, errorReason, now);
            if (!held) {
              unknown = true;
              errorReason = `把關通知${DELIVERY_UNKNOWN_MARKER}，排程狀態已變更：${reason}`;
            }
          } catch (holdError) {
            unknown = true;
            errorReason = `把關通知${DELIVERY_UNKNOWN_MARKER}，無法確認排程狀態：${safeError(holdError)}`;
            console.error("[threads-direct] failed to hold notification queue:", safeError(holdError));
          }
          await updateRunIf(run.id, {
            review_status: unknown ? "awaiting" : "delivery_failed",
            ...(unknown ? {} : { review_token_hash: null }),
            error_reason: unknown ? errorReason : `${errorReason}`,
          }, `review_status=eq.awaiting&review_token_hash=eq.${encodeURIComponent(hashToken(rawToken))}`);
          result.failed.push({ brand, error: errorReason });
        }
      }
    } catch (error) {
      if (reviewEnabled && activeRunId) {
        try {
          const recovered = activeQueueId
            ? activeQueueId
            : (await pipelineDb<Array<{ queue_id: string | null }>>(`threads_direct_daily_runs`, `id=eq.${encodeURIComponent(activeRunId)}&select=queue_id&limit=1`))[0]?.queue_id || undefined;
          if (recovered) await holdReviewQueueIfUnapproved(String(activeRunId), recovered, `${DELIVERY_SYSTEM_HOLD_MARKER}：產稿流程中斷，保留人工審稿`, now);
        }
        catch (holdError) { console.error("[threads-direct] failed to hold interrupted notification queue:", safeError(holdError)); }
      }
      if (activeRunId) {
        try { await updateRun(activeRunId, { generation_status: "failed", error_reason: safeError(error), qa_json: { model_usage: summarizeThreadsUsage(usageCalls) } }, "generating"); }
        catch (writeError) { console.error("[threads-direct] failed to record run failure:", safeError(writeError)); }
      }
      result.failed.push({ brand, error: safeError(error) });
    }
  }
  if (reviewEnabled) {
    // 同晚第二輪只處理本次剛產生、第一次通知失敗的稿；不在同一輪無限重試。
    try {
      const sameNightRuns = await pipelineDb<ReviewDeliveryRunRow[]>("threads_direct_daily_runs",
        `generation_status=eq.generated&review_status=in.(delivery_failed,awaiting)&notified_at=is.null&created_at=gte.${encodeURIComponent(runStartedAt)}&select=id,queue_id,brand,posting_date,structure_type,original_content,final_content,qa_json,review_status,error_reason,notified_at,created_at&limit=100`);
      for (const run of sameNightRuns.filter((row) => isAutomaticThreadsBrand(row.brand) && deliveryRetryEligible(row.error_reason))) {
        try {
          const retried = await retryFailedReviewDelivery(run, formBaseUrl, now, true);
          if (retried.ok) result.notified.push(run.brand);
          else result.failed.push({ brand: run.brand, error: retried.error || "同晚第二輪通知補送失敗" });
        } catch (error) {
          result.failed.push({ brand: run.brand, error: `同晚第二輪通知補送失敗：${safeError(error)}` });
        }
      }
    } catch (error) {
      console.error("[threads-direct] failed to load same-night notification retries:", safeError(error));
    }
  }
  return result;
}

async function sendThreadsRevisionNotification(input: {
  queueId: string;
  brand: ThreadsBrand;
  feedback: string;
  scheduledAt: string;
  content?: string;
  minorTitles?: string[];
  reason?: string;
  success: boolean;
  formBaseUrl: string;
  rawToken: string;
}): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("Telegram 通知未設定");
  const message = buildThreadsRevisionNotificationMessage(input);
  await sendTelegramMessage({ token, chatId, message });
}

export function buildThreadsRevisionMetadata(claim: Pick<ThreadsRevisionClaim, "structure_type" | "qa_json" | "experiment_json">, draftQa: Record<string, unknown> = {}): Record<string, unknown> {
  const hookId = claim.qa_json?.hook_id || claim.experiment_json?.threads_hook_id;
  const methodVersion = claim.qa_json?.threads_method_version || claim.qa_json?.writing_rules_version || THREADS_METHOD_VERSION;
  return {
    ...draftQa,
    genre: "Threads 直發",
    group: "直發",
    structure_type: claim.structure_type,
    ...(hookId ? { hook_id: hookId } : {}),
    threads_method_version: methodVersion,
  };
}

function revisionHistory(claim: ThreadsRevisionClaim, feedback: string, draft: ThreadsRevisionDraft | null, reason?: string): Record<string, unknown> {
  const metered = draft as (ThreadsRevisionDraft & { modelCalls?: TextModelCallUsage[]; estimatedCostUsd?: number | null }) | null;
  return {
    feedback,
    before: claim.previous_content,
    after: draft?.content || null,
    severity: draft?.severity || "error",
    qa: buildThreadsRevisionMetadata(claim, draft?.qa || {}),
    genre: "Threads 直發",
    group: "直發",
    model_calls: metered?.modelCalls || [],
    model_call_count: metered?.modelCalls?.length || 0,
    estimated_cost_usd: metered?.estimatedCostUsd ?? null,
    ...(reason ? { error: reason } : {}),
  };
}

async function reviseThreadsReview(input: {
  queueId: string; token: string; feedback: string; shortEditFallback: boolean;
}): Promise<Record<string, unknown>> {
  const formBaseUrl = process.env.N8N_THREADS_REVIEW_FORM_URL || "";
  if (!formBaseUrl || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    throw new Error("重寫前需設定 n8n Form 與 Telegram 通知，未修改排程列");
  }
  const rawToken = randomBytes(24).toString("base64url");
  const nextTokenHash = hashToken(rawToken);
  const claim = await rpc<ThreadsRevisionClaim>("threads_claim_direct_revision", {
    p_queue_id: input.queueId,
    p_review_token_hash: hashToken(input.token),
    p_feedback: input.feedback,
    p_next_token_hash: nextTokenHash,
    p_now: new Date().toISOString(),
  });
  assertThreadsRevisionEligibility({
    reviewStatus: claim.review_status,
    queueStatus: claim.queue_was_pending ? "pending" : "cancelled",
    reviseCount: claim.revise_count - 1,
  });

  const run = await runThreadsReviewRevision(claim, {
    rewrite: (row) => rewriteThreadsFromFeedback(row, input.feedback),
    save: async (row, draft) => {
      await rpc("threads_complete_direct_revision", {
        p_queue_id: row.queue_id,
        p_review_token_hash: nextTokenHash,
        p_content: draft.content,
        p_history: revisionHistory(row, input.feedback, draft),
      });
      const held = await holdReviewQueueIfUnapproved(row.run_id, row.queue_id, `${DELIVERY_SYSTEM_HOLD_MARKER}：等待重寫通知結果`, new Date());
      if (!held) throw new NotificationStateUnknownError("重寫完成後無法保留排程，結果不明");
    },
    block: async (row, draft, reason) => {
      await rpc("threads_fail_direct_revision", {
        p_queue_id: row.queue_id,
        p_review_token_hash: nextTokenHash,
        p_reason: reason,
        p_history: revisionHistory(row, input.feedback, draft, reason),
      });
    },
    notify: async ({ claim: row, draft, success, reason }) => {
      if (success && claim.queue_was_pending) {
        const held = await holdReviewQueue(row.queue_id, `${DELIVERY_SYSTEM_HOLD_MARKER}：等待重寫通知結果`, new Date());
        if (!held) throw new NotificationStateUnknownError("重寫通知前無法保留排程，結果不明");
      }
      await sendThreadsRevisionNotification({
        queueId: row.queue_id, brand: row.brand, feedback: input.feedback, scheduledAt: row.scheduled_at,
        content: success ? draft?.content : undefined,
        minorTitles: success && Array.isArray(draft?.qa.minor_review_titles) ? draft.qa.minor_review_titles : [],
        reason, success, formBaseUrl, rawToken,
      });
      if (success && claim.queue_was_pending) {
        const resumeAt = new Date();
        if (!Number.isFinite(Date.parse(row.scheduled_at)) || Date.parse(row.scheduled_at) <= resumeAt.getTime() + 30 * 60 * 1000) {
          const next = await findNextReviewSlot(row.brand, resumeAt);
          if (!next) throw new NotificationStateUnknownError("重寫通知已送出，但沒有未來可用排程時段");
          const shifted = await pipelineDb<unknown[]>("social_publish_queue", `id=eq.${encodeURIComponent(row.queue_id)}&status=eq.cancelled`, {
            method: "PATCH", body: JSON.stringify({ scheduled_at: next.scheduledAt, error: `${DELIVERY_SYSTEM_HOLD_MARKER}：等待人工審稿`, updated_at: resumeAt.toISOString() }),
          });
          if (shifted.length !== 1) throw new NotificationStateUnknownError("重寫通知已送出，但改期狀態不明");
          const updatedPosting = await updateRunIf(claim.run_id, { posting_date: next.date }, `review_status=eq.revised&review_token_hash=eq.${encodeURIComponent(nextTokenHash)}`);
          if (!updatedPosting) throw new NotificationStateUnknownError("重寫通知已送出，但審稿狀態已變更");
        }
        let resumed = false;
        try { resumed = await resumeHeldReviewQueue(row.run_id, row.queue_id, nextTokenHash, new Date()); }
        catch (resumeError) { throw new NotificationStateUnknownError(`重寫通知已送出，但恢復排程失敗：${telegramErrorReason(resumeError)}`); }
        if (!resumed) throw new NotificationStateUnknownError("重寫通知已送出，但恢復排程狀態不明");
      }
    },
  });
  let revisionReviewStatus: "revised" | "delivery_failed" = "revised";
  if (run.blocked && (run.reason?.startsWith("通知失敗：") || run.reason?.includes(DELIVERY_UNKNOWN_MARKER))) {
    const reason = telegramErrorReason(run.reason);
    const unknown = run.reason.includes(DELIVERY_UNKNOWN_MARKER);
    let held = true;
    try { held = await holdReviewQueueIfUnapproved(claim.run_id, claim.queue_id, `${DELIVERY_SYSTEM_HOLD_MARKER}：${reason}`, new Date()); }
    catch (holdError) { held = false; console.error("[threads-direct] failed to hold blocked revision queue:", safeError(holdError)); }
    if (held) {
      try {
        await pipelineDb<unknown[]>("social_publish_queue", `id=eq.${encodeURIComponent(claim.queue_id)}&status=eq.cancelled`, {
          method: "PATCH", body: JSON.stringify({ error: `${DELIVERY_SYSTEM_HOLD_MARKER}：${reason}`, updated_at: new Date().toISOString() }),
        });
      } catch (error) { console.error("[threads-direct] failed to mark blocked revision queue:", safeError(error)); }
    }
    revisionReviewStatus = unknown ? "revised" : "delivery_failed";
    await updateRunIf(claim.run_id, {
      review_status: unknown ? "revised" : "delivery_failed",
      ...(unknown ? {} : { review_token_hash: null }),
      error_reason: unknown ? `${DELIVERY_UNKNOWN_MARKER}：${reason}` : `${DELIVERY_SYSTEM_HOLD_MARKER}：${reason}`,
    }, `review_token_hash=eq.${encodeURIComponent(nextTokenHash)}`);
  }
  if (!run.success && !run.blocked && run.reason) {
    const reason = telegramErrorReason(run.reason);
    const unknown = run.reason.includes(DELIVERY_UNKNOWN_MARKER) || telegramDeliveryUnknown(run.reason) || notificationStateUnknown(run.reason);
    let held = true;
    if (claim.queue_was_pending) {
      try { held = await holdReviewQueueIfUnapproved(claim.run_id, claim.queue_id, `${unknown ? DELIVERY_UNKNOWN_MARKER : DELIVERY_SYSTEM_HOLD_MARKER}：${reason}`, new Date()); }
      catch (holdError) { held = false; console.error("[threads-direct] failed to hold revision queue:", safeError(holdError)); }
    }
    if (!held) {
      revisionReviewStatus = "revised";
      await updateRunIf(claim.run_id, { error_reason: `${DELIVERY_UNKNOWN_MARKER}：通知失敗且排程狀態已變更：${reason}` }, `review_token_hash=eq.${encodeURIComponent(nextTokenHash)}`);
    } else if (unknown) {
      await updateRunIf(claim.run_id, { review_status: "revised", error_reason: `${DELIVERY_UNKNOWN_MARKER}：${reason}` }, `review_token_hash=eq.${encodeURIComponent(nextTokenHash)}`);
    } else {
      revisionReviewStatus = "delivery_failed";
      await updateRunIf(claim.run_id, { review_status: "delivery_failed", review_token_hash: null, error_reason: `${DELIVERY_SYSTEM_HOLD_MARKER}：${reason}` }, `review_token_hash=eq.${encodeURIComponent(nextTokenHash)}`);
    }
  }
  const draft = run.draft as (ThreadsRevisionDraft & { modelCalls?: TextModelCallUsage[]; estimatedCostUsd?: number | null }) | null;
  const fallbackNote = input.shortEditFallback ? "原「修改後貼文」少於 150 字，已轉成退回重寫意見。" : "";
  return {
    ok: true,
    action: "revise",
    success: run.success,
    blocked: run.blocked,
    modified: run.success,
    message: [fallbackNote, run.message].filter(Boolean).join(" "),
    ...(run.reason ? { error: run.reason } : {}),
    queue_id: claim.queue_id,
    review_status: revisionReviewStatus,
    scheduled_at: claim.scheduled_at,
    schedule_delayed: claim.schedule_delayed,
    model_call_count: draft?.modelCalls?.length || 0,
    estimated_cost_usd: draft?.estimatedCostUsd ?? null,
    qa: draft?.qa || null,
  };
}

export async function getThreadsReviewFeedbackReport(limit = 200): Promise<Array<Record<string, unknown>>> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 200));
  const rows = await pipelineDb<Array<{
    queue_id: string; brand: ThreadsBrand; posting_date: string; topic_id: string | null;
    original_content: string | null; final_content: string | null; review_feedback: Array<{ at: string; text: string }>;
    review_rewrite_history: Array<Record<string, unknown>>;
  }>>("threads_direct_daily_runs", `generation_status=eq.generated&select=queue_id,brand,posting_date,topic_id,original_content,final_content,review_feedback,review_rewrite_history&order=posting_date.desc&limit=${safeLimit}`);
  const reviewed = rows.filter((row) => Array.isArray(row.review_feedback) && row.review_feedback.length > 0);
  const topicIds = [...new Set(reviewed.map((row) => row.topic_id).filter((id): id is string => Boolean(id)))];
  const topicRows = topicIds.length
    ? await pipelineDb<Array<{ id: string; article_title: string | null; summary: string | null }>>("topic_ledger", `id=in.(${topicIds.map(encodeURIComponent).join(",")})&select=id,article_title,summary`)
    : [];
  const topics = new Map(topicRows.map((row) => [row.id, row]));
  return reviewed.flatMap((row) => row.review_feedback.map((feedback, index) => {
    const rewrite = row.review_rewrite_history?.[index] || {};
    const topic = row.topic_id ? topics.get(row.topic_id) : undefined;
    return {
      queue_id: row.queue_id, brand: row.brand, posting_date: row.posting_date,
      topic_title: topic?.article_title || "", topic: topic?.summary || "",
      feedback_at: feedback.at, feedback: feedback.text,
      before: rewrite.before || (index === 0 ? row.original_content : row.review_rewrite_history?.[index - 1]?.after) || "",
      after: rewrite.after || "", severity: rewrite.severity || "unknown",
      error: rewrite.error || null, model_call_count: rewrite.model_call_count ?? null,
      estimated_cost_usd: rewrite.estimated_cost_usd ?? null,
    };
  }));
}

export async function applyThreadsReview(input: { queueId: string; token: string; action: string; editedContent?: string; feedback?: string }): Promise<Record<string, unknown>> {
  if (!/^[0-9a-f-]{36}$/iu.test(input.queueId) || input.token.length < 24) throw new Error("審稿連結資料不正確");
  const resolved = resolveThreadsReviewAction(input);
  if (!["approve", "block", "edit_and_approve", "revise"].includes(resolved.action)) throw new Error("選擇的審稿動作無效");
  if (resolved.action === "revise") {
    return reviseThreadsReview({
      queueId: input.queueId, token: input.token, feedback: String(resolved.feedback || ""),
      shortEditFallback: resolved.shortEditFallback,
    });
  }
  if (resolved.action === "edit_and_approve") {
    const content = String(input.editedContent || "").trim();
    if (countCharacters(content) < 150 || countCharacters(content) > 250) throw new Error("修改後正文需在 150 到 250 字之間");
    const rows = await pipelineDb<Array<{ brand: ThreadsBrand }>>("threads_direct_daily_runs", `queue_id=eq.${encodeURIComponent(input.queueId)}&select=brand&limit=1`);
    if (!rows[0]) throw new Error("找不到這則 Threads 排程");
    const erickIssues = erickHardIssues(checkErickRules(content, rows[0].brand).hits);
    if (erickIssues.length) throw new Error("修改後內容未通過：" + erickIssues.join("、"));
    if (!inspectForPublish(content, rows[0].brand, "warm").passed) throw new Error("修改後內容未通過品牌紅線");
  }
  return rpc("threads_apply_direct_review", {
    p_queue_id: input.queueId, p_review_token_hash: hashToken(input.token), p_action: resolved.action,
    p_edited_content: resolved.action === "edit_and_approve" ? String(input.editedContent || "").trim() : null,
  });
}
