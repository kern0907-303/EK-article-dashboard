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

export function buildThreadsFeedbackRewritePrompt(basePrompt: string, previousContent: string, feedback: string): string {
  return [
    basePrompt,
    `最高優先指示：Erick 的修改意見：${feedback}\n逐條修正，其他保持不變；不得加入題目沒有的事實。`,
    "先前稿件：\n" + previousContent,
    "只回一個 JSON 物件，欄位只含 post、exampleAnswers、readerAction；不得加 Markdown 或前後說明。",
  ].join("\n\n");
}

export function buildThreadsFeedbackReviewPrompt(basePrompt: string, feedback: string): string {
  return [
    basePrompt,
    `Erick 的修改意見（必須逐條落實）：${feedback}`,
    "審稿時確認每一點都已在貼文中清楚修正，不能用刪掉相關資訊或模糊帶過來取得 pass。若題目沒有提供意見要求的事實，不能自行補猜；請 pass=false、failedRuleIds 加入 REVISION_FEEDBACK，並在 fix 說明缺少哪項題目資訊。",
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
    try {
      await dependencies.notify({ claim, draft, success: true });
    } catch (error) {
      throw new Error("新稿已保存，但 Telegram 通知失敗：" + errorMessage(error));
    }
    return { success: true, blocked: false, message: "已重寫，新稿已傳到 Telegram", draft };
  } catch (error) {
    const reason = errorMessage(error).slice(0, 500);
    await dependencies.block(claim, draft, reason);
    await dependencies.notify({ claim, draft, success: false, reason });
    return { success: false, blocked: true, message: "重寫沒過，已擋下", reason, draft };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
