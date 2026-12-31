import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeThreadsReviewAction } from "../src/lib/threads-review-actions";
import { parseContentReview } from "../src/data/skills/threads-content-review";
import {
  assertThreadsRevisionEligibility, buildThreadsFeedbackReviewPrompt, buildThreadsFeedbackRewritePrompt, buildThreadsRevisionFactSource, buildThreadsRevisionFeedbackHistory, buildThreadsRevisionNotificationMessage, feedbackRequestsIndustry, feedbackRequestsTopicChange, finalizeThreadsRevisionSeverity, missingThreadsIndustryFeedbackReason, resolveThreadsReviewAction,
  rescheduleThreadsReviewIfNeeded, runThreadsReviewRevision, shouldResumeThreadsQueue,
} from "../src/lib/threads-review-revision";
import { buildThreadsRevisionMetadata, shouldResumeThreadsAfterNotification, THREADS_DIRECT_RUN_CONFLICT_TARGET } from "../src/lib/threads-direct-server";

async function main() {
assert.equal(normalizeThreadsReviewAction("退回重寫"), "revise");

const basePrompt = "原產稿提示詞";
const feedbackPrompt = buildThreadsFeedbackRewritePrompt(basePrompt, "先前全文", "把行業說清楚");
assert.ok(feedbackPrompt.startsWith(basePrompt));
assert.ok(feedbackPrompt.includes("最高優先指示：Erick 的修改意見：把行業說清楚"));
assert.ok(feedbackPrompt.includes("逐條修正，其他保持不變；不得加入題目沒有的事實。"));
assert.ok(feedbackPrompt.includes("意見裡提供的行業、身分、數字可以直接寫進正文；意見沒提供的，仍不可自行補。"));
assert.ok(feedbackPrompt.includes("正文要直接出現『美髮業』"), "意見的事實詞須在正文明確保留");
assert.ok(feedbackPrompt.includes("『二十多坪』不能改成『二十坪』"), "重寫須保留來源數字的精確程度");
assert.ok(feedbackPrompt.includes("我建議你……"), "立場句仍以讀者為主角");
assert.ok(feedbackPrompt.includes("readerAction 欄位"), "重寫要明確回填讀者動作欄位");
assert.ok(feedbackPrompt.includes("failedRuleIds 與程式硬性問題"), "重寫須逐項修正審稿與硬性問題");
assert.ok(feedbackPrompt.includes("先前全文"));
assert.equal(feedbackRequestsTopicChange(["孕婦題目太敏感，請換題"]), true);
const topicChangePrompt = buildThreadsFeedbackRewritePrompt(basePrompt, "先前全文", "孕婦題目太敏感，請換題");
assert.ok(topicChangePrompt.includes("換題指示優先"));
assert.ok(topicChangePrompt.includes("新的不敏感題目"));
const reviewPrompt = buildThreadsFeedbackReviewPrompt("原內容審稿提示詞", "行業與抽成要交代清楚");
assert.ok(reviewPrompt.startsWith("原內容審稿提示詞"));
assert.ok(reviewPrompt.includes("Erick 的修改意見（必須逐條落實）：行業與抽成要交代清楚"));
assert.ok(reviewPrompt.includes("failedRuleIds 加入 REVISION_FEEDBACK"));
assert.ok(reviewPrompt.includes("需要 Erick 補充行業"));
const initialIndustryFeedback = "抽成沒講清楚誰抽成，因為也沒說什麼行業";
const supplementalIndustryFeedback = "這是美髮業，設計師向店家抽五成";
const firstFeedbackHistory = buildThreadsRevisionFeedbackHistory([], initialIndustryFeedback);
const firstFactSource = buildThreadsRevisionFactSource("題目摘要：店家談租金，原文未說明行業", firstFeedbackHistory);
assert.ok(firstFactSource.includes(`Erick 補充（可當事實使用）：\n${initialIndustryFeedback}`));
assert.equal(feedbackRequestsIndustry(firstFeedbackHistory), true);
assert.equal(missingThreadsIndustryFeedbackReason(firstFactSource, firstFeedbackHistory), "需要 Erick 補充行業", "未補行業時以明確原因 fail closed");
const secondFeedbackHistory = buildThreadsRevisionFeedbackHistory([{ at: "prior", text: initialIndustryFeedback }], supplementalIndustryFeedback);
const secondFactSource = buildThreadsRevisionFactSource("題目摘要：店家談租金，原文未說明行業", secondFeedbackHistory);
assert.deepEqual(secondFeedbackHistory, [initialIndustryFeedback, supplementalIndustryFeedback], "本次與先前意見依序納入事實來源");
assert.ok(secondFactSource.includes("美髮業，設計師向店家抽五成"));
assert.equal(missingThreadsIndustryFeedbackReason(secondFactSource, secondFeedbackHistory), null, "補充行業後不再觸發缺行業擋稿");
const feedbackHistoryMigration = readFileSync("docs/sql/2026-12-10_threads_review_feedback_source.sql", "utf8");
assert.ok(feedbackHistoryMigration.includes("'review_feedback', feedback_history"), "revision claim 回傳含本次與先前意見的完整歷史");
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

const notificationFailureCalls: string[] = [];
const notificationFailureRevision = await runThreadsReviewRevision("claimed", {
  rewrite: async () => ({ content: "保留的新稿", severity: "pass", qa: { final_severity: "pass" } }),
  save: async () => { notificationFailureCalls.push("save"); },
  block: async () => { notificationFailureCalls.push("block"); },
  notify: async () => { notificationFailureCalls.push("notify"); throw new Error("連線結果不明"); },
});
assert.equal(notificationFailureRevision.success, false, "通知失敗不算送達");
assert.equal(notificationFailureRevision.blocked, false, "新稿已保存時通知失敗不可作廢排程");
assert.deepEqual(notificationFailureCalls, ["save", "notify"]);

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

const unknownBlockedRevision = await runThreadsReviewRevision("claimed", {
  rewrite: async () => ({ content: "不合格稿", severity: "major", qa: { final_severity: "major" } }),
  save: async () => undefined,
  block: async () => undefined,
  notify: async () => { throw Object.assign(new Error("timeout"), { unknownDelivery: true }); },
});
assert.equal(unknownBlockedRevision.blocked, true);
assert.ok(unknownBlockedRevision.reason?.includes("通知結果不明，不自動重送"), "擋下通知結果不明要保留明確標記");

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
const directRevisionMeta = buildThreadsRevisionMetadata({
  structure_type: "J4",
  qa_json: { hook_id: "challenge", threads_method_version: "threads-direct-v2.5" },
  experiment_json: {},
}, { final_severity: "pass" });
assert.equal(directRevisionMeta.genre, "Threads 直發");
assert.equal(directRevisionMeta.group, "直發");
assert.equal(directRevisionMeta.structure_type, "J4");
assert.equal(directRevisionMeta.hook_id, "challenge");
assert.equal(directRevisionMeta.threads_method_version, "threads-direct-v2.5");
assert.equal(THREADS_DIRECT_RUN_CONFLICT_TARGET, "brand,posting_date", "no_topic 與產稿共用品牌加日期唯一鍵");
assert.equal(shouldResumeThreadsAfterNotification({ notificationOk: true, majorReview: false, rewriteBlocked: false }), true, "正常通知成功才恢復排程");
assert.equal(shouldResumeThreadsAfterNotification({ notificationOk: true, majorReview: true, rewriteBlocked: false }), false, "major 稿按通過前不能恢復排程");
assert.equal(shouldResumeThreadsAfterNotification({ notificationOk: true, majorReview: false, rewriteBlocked: true }), false, "硬擋稿不能恢復排程");

console.log("Threads review revision: success, major block, limit, short-edit fallback, sent guard, and reschedule passed");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
