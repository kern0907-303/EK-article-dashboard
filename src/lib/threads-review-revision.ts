import { topicSummaryHasExplicitIndustry } from "@/data/skills/threads-method";

export type ReviewStatusForRevision = "awaiting" | "revised" | string;

export function assertThreadsRevisionEligibility(input: {
  reviewStatus: ReviewStatusForRevision;
  queueStatus: string;
  reviseCount: number;
}): void {
  if (input.queueStatus === "sent" || input.queueStatus === "sending") {
    throw new Error("這則 Threads 已發出或正在發出，不能退回重寫");
  }
  if (!["pending", "cancelled"].includes(input.queueStatus)) {
    throw new Error("這則 Threads 目前不在可重寫狀態");
  }
  if (!["awaiting", "revised"].includes(input.reviewStatus)) {
    throw new Error("審稿連結已失效，只有待把關或已重寫的稿件可以退回重寫");
  }
  if (input.reviseCount >= 2) throw new Error("每則最多退回重寫 2 次");
}

export function resolveThreadsReviewAction(input: {
  action: string;
  editedContent?: string;
  feedback?: string;
}): { action: string; feedback?: string; shortEditFallback: boolean } {
  if (input.action === "edit_and_approve") {
    const content = String(input.editedContent || "").trim();
    if (Array.from(content).length < 150) {
      if (!content) {
        const feedback = String(input.feedback || "").trim();
        if (feedback) return { action: "revise", feedback, shortEditFallback: true };
        throw new Error("請填入修改後貼文，或提供退回重寫意見");
      }
      return { action: "revise", feedback: content, shortEditFallback: true };
    }
    return { action: input.action, shortEditFallback: false };
  }
  if (input.action === "revise") {
    const feedback = String(input.feedback || "").trim();
    if (!feedback) throw new Error("退回重寫時，請填寫「哪裡不行（給重寫用）」");
    if (Array.from(feedback).length > 1200) throw new Error("重寫意見最多 1200 字");
    return { action: input.action, feedback, shortEditFallback: false };
  }
  return { action: input.action, shortEditFallback: false };
}

export function rescheduleThreadsReviewIfNeeded(scheduledAt: string, now: Date): { scheduledAt: string; delayed: boolean } {
  const scheduled = new Date(scheduledAt);
  if (!Number.isFinite(scheduled.getTime())) throw new Error("排程時間格式不正確");
  if (scheduled.getTime() - now.getTime() < 30 * 60 * 1000) {
    return { scheduledAt: new Date(scheduled.getTime() + 2 * 60 * 60 * 1000).toISOString(), delayed: true };
  }
  return { scheduledAt: scheduled.toISOString(), delayed: false };
}

export function shouldResumeThreadsQueue(queueStatus: string, experimentJson: Record<string, unknown>): boolean {
  return queueStatus === "pending" || experimentJson.rewrite_blocked === true || experimentJson.rewrite_blocked === "true";
}

export function buildThreadsRevisionFeedbackHistory(
  reviewFeedback: Array<{ at?: string; text?: unknown }> | null | undefined,
  currentFeedback: string,
): string[] {
  const history = (Array.isArray(reviewFeedback) ? reviewFeedback : [])
    .map((item) => String(item?.text || "").trim())
    .filter(Boolean);
  const current = String(currentFeedback || "").trim();
  if (current && history[history.length - 1] !== current) history.push(current);
  return history;
}

export function buildThreadsRevisionFactSource(sceneSummary: string, feedbackHistory: string[]): string {
  const feedback = feedbackHistory.map((item) => item.trim()).filter(Boolean);
  return feedback.length
    ? `${sceneSummary}\nErick 補充（可當事實使用）：\n${feedback.join("\n")}`
    : sceneSummary;
}

export function feedbackRequestsIndustry(feedbackHistory: string[]): boolean {
  return feedbackHistory.some((item) => /行業|產業|業種/u.test(item));
}

/** Erick 的退稿若明確要求換題或指出題目敏感，不能只在原題上修飾字句。 */
export function feedbackRequestsTopicChange(feedbackHistory: string[]): boolean {
  return feedbackHistory.some((item) => /換題|换题|改題|改题|題目(?:太|過於)?敏感|题目(?:太|过于)?敏感|不要(?:再)?寫(?:這個|這類|這個題目)|不要(?:再)?写(?:这个|这类|这个题目)|換一個主題|换一个主题/u.test(item));
}

export function missingThreadsIndustryFeedbackReason(factSource: string, feedbackHistory: string[]): string | null {
  return feedbackRequestsIndustry(feedbackHistory) && !topicSummaryHasExplicitIndustry(factSource)
    ? "需要 Erick 補充行業"
    : null;
}

export function buildThreadsFeedbackRewritePrompt(basePrompt: string, previousContent: string, feedback: string): string {
  const topicChange = feedbackRequestsTopicChange([feedback]);
  return [
    basePrompt,
    topicChange
      ? `最高優先指示：Erick 的修改意見：${feedback}\n本次換題指示優先，改用新的不敏感題目，不要保留原題內容；不得加入題目沒有的事實。`
      : `最高優先指示：Erick 的修改意見：${feedback}\n逐條修正，其他保持不變；不得加入題目沒有的事實。`,
    ...(topicChange ? ["這次意見要求換題：不要在原題上換同義詞或修飾，改選一個不敏感的日常題目重新寫；不得沿用原題的敏感人物、事件、年份或數字，也不要把原題寫成只是換包裝。"] : []),
    "意見裡提供的行業、身分、數字可以直接寫進正文；意見沒提供的，仍不可自行補。",
    "意見提供的行業、職業、身分和數字要用相同字詞在正文明確寫出；例如意見說『美髮業』，正文要直接出現『美髮業』，不能只改寫成『美髮店』。",
    "保留題目數字的精確程度：『二十多坪』不能改成『二十坪』；不得推導題目沒有提供的比例、毛利或剩餘金額。補充事實需照意見原意寫明誰對誰抽成。",
    "讓讀者保持主角：若需表達立場，用一句『我建議你……』把建議指向讀者；刪除作者感受、逗趣表演、誇大承諾和假急迫。保留來源中的具體人物與場面，不虛構經歷。",
    "交稿檢查：首句 25 字內，直接點出讀者與題目；共 3 到 5 段、每段不超過 80 字。最後一到兩段要有今天能執行的動作，明確使用『列出、對照、檢查、寫下、填寫』其中一個動詞，並在 JSON readerAction 欄位用一句話回答讀者能做什麼。",
    "逐項套用本次審稿列出的 failedRuleIds 與程式硬性問題；修正後要實際符合每條規則，不能只在 JSON 欄位宣稱已符合。避免口號、行內術語、對比句、無來源的因果或結果承諾。",
    "若『其他保持不變』與必過的硬性檢查或審稿 major 衝突，必須改動造成問題的句子直到通過；只保留沒有問題的原文，不能因為少改而帶著 major 交稿。",
    "先前稿件：\n" + previousContent,
    "只回一個 JSON 物件，欄位只含 post、exampleAnswers、readerAction；不得加 Markdown 或前後說明。",
  ].join("\n\n");
}

export function buildThreadsFeedbackReviewPrompt(basePrompt: string, feedback: string): string {
  const topicChange = feedbackRequestsTopicChange([feedback]);
  return [
    basePrompt,
    `Erick 的修改意見（必須逐條落實）：${feedback}`,
    ...(topicChange ? ["這次意見是換題要求：審稿時確認正文已改成不敏感的新題，沒有只替換原題同義詞；若仍停留在原題，列 REVISION_FEEDBACK。"] : []),
    "審稿時確認每一點都已在貼文中清楚修正，不能用刪掉相關資訊或模糊帶過來取得 pass。若題目沒有提供意見要求的事實，不能自行補猜；請 pass=false、failedRuleIds 加入 REVISION_FEEDBACK，並在 fix 說明缺少哪項題目資訊。",
    "若意見要求行業，但原題摘要與意見均未列明可確認的行業，必須 pass=false、failedRuleIds 加入 REVISION_FEEDBACK，並在 fix 寫「需要 Erick 補充行業」。",
  ].join("\n\n");
}

export function finalizeThreadsRevisionSeverity(
  severity: "pass" | "minor" | "major",
  publishPassed: boolean,
  failedRuleIds: string[],
): "pass" | "minor" | "major" {
  return !publishPassed || failedRuleIds.includes("REVISION_FEEDBACK") ? "major" : severity;
}

export function buildThreadsRevisionNotificationMessage(input: {
  queueId: string;
  brand: "abl" | "nas" | "i8";
  feedback: string;
  scheduledAt: string;
  content?: string;
  minorTitles?: string[];
  reason?: string;
  success: boolean;
  formBaseUrl: string;
  rawToken: string;
}): string {
  const link = new URL(input.formBaseUrl);
  link.searchParams.set("queue_id", input.queueId);
  link.searchParams.set("token", input.rawToken);
  const brandName = input.brand === "abl" ? "艾伯林量子調頻" : input.brand === "nas" ? "平衡空間" : "初八企業顧問";
  const scheduledLabel = new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(input.scheduledAt));
  return [
    input.success ? `Threads 退回重寫｜${brandName}` : `Threads 重寫沒過，已擋下｜${brandName}`,
    `依你的意見重寫：${input.feedback}`,
    ...(input.success ? [] : [`原因：${input.reason || "重寫流程失敗"}`]),
    ...(input.content ? ["新稿全文：", input.content] : []),
    ...(input.minorTitles?.length ? ["可再改：" + input.minorTitles.join("、")] : []),
    `排程時間：${scheduledLabel}`,
    "可選：通過／擋下／修改後通過／退回重寫",
    `n8n Form：${link.toString()}`,
  ].join("\n");
}

export interface ThreadsRevisionDraft {
  content: string;
  severity: "pass" | "minor" | "major";
  qa: Record<string, unknown>;
  modelCalls?: unknown[];
  estimatedCostUsd?: number | null;
}

export async function runThreadsReviewRevision<Claim, Draft extends ThreadsRevisionDraft>(
  claim: Claim,
  dependencies: {
    rewrite: (claim: Claim) => Promise<Draft>;
    save: (claim: Claim, draft: Draft) => Promise<void>;
    block: (claim: Claim, draft: Draft | null, reason: string) => Promise<void>;
    notify: (input: { claim: Claim; draft: Draft | null; success: boolean; reason?: string }) => Promise<void>;
  },
): Promise<{ success: boolean; blocked: boolean; message: string; reason?: string; draft: Draft | null }> {
  let draft: Draft | null = null;
  let saved = false;
  try {
    draft = await dependencies.rewrite(claim);
    if (draft.severity === "major") {
      const qa = draft.qa as Record<string, unknown>;
      const failed = Array.isArray(qa.final_failed_rule_ids) ? qa.final_failed_rule_ids.join("、") : "";
      const hard = Array.isArray(qa.final_hard_issues) ? qa.final_hard_issues.join("；") : "";
      const failure = typeof qa.failure_reason === "string" ? qa.failure_reason : "";
      throw new Error(["重寫後審稿仍判為 major", failed ? `未過規則：${failed}` : "", hard ? `硬性問題：${hard}` : "", failure].filter(Boolean).join("；"));
    }
    await dependencies.save(claim, draft);
    saved = true;
    try {
      await dependencies.notify({ claim, draft, success: true });
    } catch (error) {
      const unknown = Boolean((error as { unknownDelivery?: unknown } | null)?.unknownDelivery);
      return { success: false, blocked: false, message: unknown ? "新稿已保存，但通知結果不明，保留排程不自動重送" : "新稿已保存，但 Telegram 通知失敗，保留排程等待下一輪補送", reason: `${unknown ? "通知結果不明，不自動重送：" : ""}${errorMessage(error)}`, draft };
    }
    return { success: true, blocked: false, message: "已重寫，新稿已傳到 Telegram", draft };
  } catch (error) {
    if (saved) return { success: false, blocked: false, message: "新稿已保存，但通知狀態不明，保留排程等待下一輪補送", reason: errorMessage(error), draft };
    const reason = errorMessage(error).slice(0, 500);
    await dependencies.block(claim, draft, reason);
    try {
      await dependencies.notify({ claim, draft, success: false, reason });
    } catch (notifyError) {
      const unknown = Boolean((notifyError as { unknownDelivery?: unknown } | null)?.unknownDelivery)
        || Boolean((notifyError as { stateUnknown?: unknown } | null)?.stateUnknown);
      return {
        success: false,
        blocked: true,
        message: "重寫沒過，已擋下，但 Telegram 通知失敗，等待下一輪補送",
        reason: `${unknown ? "通知結果不明，不自動重送：" : "通知失敗："}${errorMessage(notifyError).slice(0, 500)}`,
        draft,
      };
    }
    return { success: false, blocked: true, message: "重寫沒過，已擋下", reason, draft };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
