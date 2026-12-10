import assert from "node:assert/strict";
import { normalizeThreadsReviewAction } from "../src/lib/threads-review-actions";
import { parseContentReview } from "../src/data/skills/threads-content-review";
import {
  assertThreadsRevisionEligibility, buildThreadsFeedbackReviewPrompt, buildThreadsFeedbackRewritePrompt, buildThreadsRevisionNotificationMessage, finalizeThreadsRevisionSeverity, resolveThreadsReviewAction,
  rescheduleThreadsReviewIfNeeded, runThreadsReviewRevision, shouldResumeThreadsQueue,
} from "../src/lib/threads-review-revision";

async function main() {
assert.equal(normalizeThreadsReviewAction("退回重寫"), "revise");

const basePrompt = "原產稿提示詞";
const feedbackPrompt = buildThreadsFeedbackRewritePrompt(basePrompt, "先前全文", "把行業說清楚");
assert.ok(feedbackPrompt.startsWith(basePrompt));
assert.ok(feedbackPrompt.includes("最高優先指示：Erick 的修改意見：把行業說清楚"));
assert.ok(feedbackPrompt.includes("逐條修正，其他保持不變；不得加入題目沒有的事實。"));
assert.ok(feedbackPrompt.includes("先前全文"));
const reviewPrompt = buildThreadsFeedbackReviewPrompt("原內容審稿提示詞", "行業與抽成要交代清楚");
assert.ok(reviewPrompt.startsWith("原內容審稿提示詞"));
assert.ok(reviewPrompt.includes("Erick 的修改意見（必須逐條落實）：行業與抽成要交代清楚"));
assert.ok(reviewPrompt.includes("failedRuleIds 加入 REVISION_FEEDBACK"));
assert.equal(finalizeThreadsRevisionSeverity("pass", true, ["REVISION_FEEDBACK"]), "major", "未落實意見時強制 major");
assert.equal(finalizeThreadsRevisionSeverity("pass", false, []), "major", "品牌紅線不通過時強制 major");
assert.deepEqual(parseContentReview(JSON.stringify({ pass: false, failedRuleIds: ["REVISION_FEEDBACK"], fix: "題目缺少行業資料，無法照意見命名行業。" }), "threads").failedRuleIds, ["REVISION_FEEDBACK"], "審稿器保留意見未落實的專用規則");

const telegramSuccess = buildThreadsRevisionNotificationMessage({
  queueId: "00000000-0000-4000-8000-000000000001", brand: "i8", feedback: "說清楚行業與誰抽成",
  scheduledAt: "2026-12-11T00:00:00.000Z", content: "完整新稿全文", success: true,
  formBaseUrl: "https://example.test/review", rawToken: "replacement-token",
});
assert.ok(telegramSuccess.includes("依你的意見重寫：說清楚行業與誰抽成"));
assert.ok(telegramSuccess.includes("新稿全文：\n完整新稿全文"));
assert.ok(telegramSuccess.includes("queue_id=00000000-0000-4000-8000-000000000001"));
assert.ok(telegramSuccess.includes("token=replacement-token"));
assert.ok(telegramSuccess.includes("排程時間："));
const telegramFailure = buildThreadsRevisionNotificationMessage({
  queueId: "00000000-0000-4000-8000-000000000001", brand: "i8", feedback: "請修清楚",
  scheduledAt: "2026-12-11T00:00:00.000Z", reason: "審稿未過 F1", success: false,
  formBaseUrl: "https://example.test/review", rawToken: "replacement-token",
});
assert.ok(telegramFailure.includes("重寫沒過，已擋下"));
assert.ok(telegramFailure.includes("原因：審稿未過 F1"));

const successCalls: string[] = [];
const successfulRevision = await runThreadsReviewRevision("claimed", {
  rewrite: async () => ({ content: "新稿全文", severity: "pass", qa: { final_severity: "pass" } }),
  save: async (_claim, draft) => { successCalls.push("save:" + draft.content); },
  block: async () => { successCalls.push("block"); },
  notify: async ({ success }) => { successCalls.push("notify:" + success); },
});
assert.equal(successfulRevision.success, true, "通過的 revise 會保存並通知");
assert.deepEqual(successCalls, ["save:新稿全文", "notify:true"]);

const majorCalls: string[] = [];
const majorRevision = await runThreadsReviewRevision("claimed", {
  rewrite: async () => ({ content: "不合格稿", severity: "major", qa: { final_severity: "major", failed: ["F1"] } }),
  save: async () => { majorCalls.push("save"); },
  block: async (_claim, draft, reason) => { majorCalls.push(`block:${draft?.content}:${reason.includes("major")}`); },
  notify: async ({ success }) => { majorCalls.push("notify:" + success); },
});
assert.equal(majorRevision.success, false, "major 結果標記為失敗");
assert.equal(majorRevision.blocked, true, "major 結果會擋下佇列列");
assert.deepEqual(majorCalls.map((call) => call.startsWith("block:") ? "block" : call), ["block", "notify:false"]);

assert.throws(() => assertThreadsRevisionEligibility({ reviewStatus: "revised", queueStatus: "pending", reviseCount: 2 }), /最多退回重寫 2 次/u, "第 3 次 revise 被拒");
assert.throws(() => assertThreadsRevisionEligibility({ reviewStatus: "awaiting", queueStatus: "sent", reviseCount: 0 }), /已發出/u, "sent 列不可 revise");
assert.throws(() => assertThreadsRevisionEligibility({ reviewStatus: "approved", queueStatus: "pending", reviseCount: 0 }), /審稿連結已失效/u);

const shortFallback = resolveThreadsReviewAction({ action: "edit_and_approve", editedContent: "這段不到 150 字，請照這個方向重寫。" });
assert.equal(shortFallback.action, "revise", "短於 150 字的手動貼文改走 revise");
assert.equal(shortFallback.feedback, "這段不到 150 字，請照這個方向重寫。");
assert.equal(shortFallback.shortEditFallback, true);
assert.equal(resolveThreadsReviewAction({ action: "edit_and_approve", editedContent: "", feedback: "請說明誰收這筆抽成" }).feedback, "請說明誰收這筆抽成");
assert.equal(resolveThreadsReviewAction({ action: "edit_and_approve", editedContent: "字".repeat(150) }).action, "edit_and_approve");
assert.throws(() => resolveThreadsReviewAction({ action: "revise", feedback: "   " }), /請填寫/u);

const now = new Date("2026-12-10T00:00:00.000Z");
const delayed = rescheduleThreadsReviewIfNeeded("2026-12-10T00:29:00.000Z", now);
assert.equal(delayed.delayed, true, "離排程少於 30 分鐘會延後");
assert.equal(delayed.scheduledAt, "2026-12-10T02:29:00.000Z", "延後是原排程時間加兩小時");
assert.deepEqual(rescheduleThreadsReviewIfNeeded("2026-12-10T00:30:00.000Z", now), {
  scheduledAt: "2026-12-10T00:30:00.000Z", delayed: false,
});
assert.equal(shouldResumeThreadsQueue("pending", {}), true);
assert.equal(shouldResumeThreadsQueue("cancelled", { rewrite_blocked: true }), true, "退回失敗後再次重寫成功會恢復原排程");
assert.equal(shouldResumeThreadsQueue("cancelled", {}), false, "一般取消狀態不會自行恢復發布");

console.log("Threads review revision: success, major block, limit, short-edit fallback, sent guard, and reschedule passed");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
