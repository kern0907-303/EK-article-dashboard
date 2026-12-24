import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildThreadsWritingPrompt, THREADS_SELECTION_QUESTIONS, threadsLengthRewriteReason } from "../src/data/skills/threads-method";
import { buildContentReviewPrompt } from "../src/data/skills/threads-content-review";
import {
  buildBatchSelectionPrompt, parseBatchSelection, recentlyRejectedTopicIds, normalizeThreadsFormatting,
  prepareThreadsFirstDraft, summarizeThreadsUsage, countRejectionReasons, weeklyRejectionCounts, separateThreadsPrompt,
  type ThreadsUsageCall,
} from "../src/lib/threads-cost-controls";

async function main() {
  const now = "2026-12-25T12:00:00.000Z";
  const topics = Array.from({ length: 12 }, (_, i) => ({ id: `id-${i + 1}`, summary: `場面${i + 1}` }));
  const prompt = buildBatchSelectionPrompt("abl", topics.map((t, i) => ({ number: i + 1, summary: t.summary })));
  for (const question of THREADS_SELECTION_QUESTIONS) assert.ok(prompt.system.includes(question));
  assert.equal(JSON.parse(prompt.user).topics.length, 12);
  const evaluations = topics.map((_, i) => ({ number: i + 1, answers: [true, i === 4, true], reason: "理由" }));
  const selected = parseBatchSelection({ selectedNumber: 5, structureType: "J1", hookId: "challenge", evaluations: evaluations.slice(0, 5) }, topics, now);
  assert.equal(selected.chosen?.topic.id, "id-5");
  assert.equal(selected.attempts.filter((a) => a.rejected_at === now).length, 4);
  const none = parseBatchSelection({ selectedNumber: null, structureType: null, hookId: null, evaluations: evaluations.map((e) => ({ ...e, answers: [false, true, true] })) }, topics, now);
  assert.equal(none.chosen, null);
  assert.equal(none.attempts.length, 12);
  const invalid = parseBatchSelection({ selectedNumber: 5, structureType: "BAD", hookId: "challenge", evaluations: evaluations.slice(0, 5) }, topics, now);
  assert.equal(invalid.chosen, null);
  assert.equal(invalid.attempts.at(-1)?.rejected_at, undefined);
  assert.throws(() => parseBatchSelection({ selectedNumber: null, evaluations: [] }, topics, now));
  const rejected = recentlyRejectedTopicIds([{ selection_attempts: [
    ...selected.attempts, { topicId: "old", accepted: false, rejected_at: "2026-12-18T12:00:00.000Z" },
    { topicId: "future", accepted: false, rejected_at: "2026-12-26T12:00:00.000Z" },
  ] }], new Date(now));
  assert.deepEqual([...rejected], ["id-1", "id-2", "id-3", "id-4"]);

  assert.equal(normalizeThreadsFormatting("**甲**—乙\n\n\n## 丙"), "甲，乙\n\n丙");
  let rewrites = 0;
  const check = (p: { post: string }) => [
    ...(threadsLengthRewriteReason(Array.from(p.post).length) ? ["長度"] : []),
    ...(/[—]/u.test(p.post) ? ["破折號"] : []),
  ];
  const rewrite = async (p: { post: string }) => { rewrites++; return p; };
  const formatted = await prepareThreadsFirstDraft({ post: "甲".repeat(80) + "—" + "乙".repeat(80) }, check, rewrite);
  assert.equal(formatted.rewriteAttempted, false);
  assert.equal(rewrites, 0);
  assert.deepEqual(formatted.originalReasons, ["破折號"]);
  const short = await prepareThreadsFirstDraft({ post: "甲—乙" }, check, rewrite);
  assert.equal(short.rewriteAttempted, true);
  assert.equal(rewrites, 1);
  assert.deepEqual(short.reasons, ["長度"]);

  const call: ThreadsUsageCall = { kind: "selection", provider: "anthropic", model: "claude-sonnet-4-6", inputTokens: 100, outputTokens: 20, cacheCreationInputTokens: 50, cacheReadInputTokens: 10, estimatedCostUsd: 0.0006, succeeded: true };
  const usage = summarizeThreadsUsage([call, { ...call, kind: "review" }, { ...call, kind: "rewrite" }]);
  assert.equal(usage.selection_count, 1);
  assert.equal(usage.review_count, 1);
  assert.equal(usage.input_tokens, 300);
  assert.equal(usage.estimated_cost_usd, 0.0018);
  assert.equal(summarizeThreadsUsage([{ ...call, estimatedCostUsd: null }]).estimated_cost_usd, null);
  const current = countRejectionReasons(["長度", "破折號", "長度"]);
  assert.deepEqual(weeklyRejectionCounts([{ qa_json: { first_draft_rejection_counts: { "長度": 2 } } }], current), { "長度": 3, "破折號": 1 });

  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const writing = buildThreadsWritingPrompt({ brand: "abl", sceneSummary: "固定題目場面", structureType: "J1", hookId: "challenge" });
  const review = buildContentReviewPrompt({ platform: "threads", brand: "abl", source: "固定題目場面", post: "固定正文", contrastCount: 1, hardIssues: ["固定檢查"] });
  // Snapshots of the original, unmodified writing and review prompt builders.
  assert.equal(hash(writing), "4c3dc1b2e9f96b978571bbc0f5eb0e55d032af2ed500fed8e84c12404f1f6ec4");
  assert.equal(hash(review), "fef8ac1e899db4bc4ced37d4765ff50739d96f1044cbed8a4606d33eee7bf7ae");
  const separated = separateThreadsPrompt(writing, [["題目場面摘要", "固定題目場面"]]);
  const restored = separated.system.replaceAll("〔使用者資料：題目場面摘要〕", JSON.parse(separated.user)["題目場面摘要"]);
  const marker = "寫作規則（依接話五步分組，每條都要套用）：";
  const originalIndex = writing.indexOf(marker);
  assert.equal(restored, writing.slice(originalIndex) + "\n\n" + writing.slice(0, originalIndex).trimEnd());
  const other = separateThreadsPrompt(buildThreadsWritingPrompt({ brand: "abl", sceneSummary: "另一個題目", structureType: "J1", hookId: "challenge" }), [["題目場面摘要", "另一個題目"]]);
  assert.equal(separated.system, other.system, "題目變動時 system 保持相同");
  console.log("Threads 省用量測試通過");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
