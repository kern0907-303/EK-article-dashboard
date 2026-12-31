import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildSeedFacebookPrompt, evaluateThreadSeedMetrics, FACEBOOK_REPLY_STEPS } from "../src/data/skills/threads-fb-seeds";
import { buildFlowStructureDirective, FLOW_STRUCTURES } from "../src/data/skills/flow-structures";
import { THREADS_EXAMPLE_QUESTIONS, THREADS_STRUCTURE_IDS } from "../src/data/skills/threads-method";

const now = new Date("2026-12-08T12:00:00.000Z");
const publishedAt = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
const observedAt = (days: number, hoursAfterPublish = 74) => new Date(Date.parse(publishedAt(days)) + hoursAfterPublish * 60 * 60 * 1000).toISOString();

const snapshots = [
  { queue_id: "q100", platform: "threads", brand: "nas", post_id: "p100", published_at: publishedAt(14), source_synced_at: observedAt(14), views: 100, reader_replies: null },
  { queue_id: "q200", platform: "threads", brand: "nas", post_id: "p200", published_at: publishedAt(12), source_synced_at: observedAt(12), views: 200, reader_replies: null },
  { queue_id: "q300", platform: "threads", brand: "nas", post_id: "p300", published_at: publishedAt(10), source_synced_at: observedAt(10), views: 200, reader_replies: null },
  { queue_id: "candidate", platform: "threads", brand: "nas", post_id: "pseed", published_at: publishedAt(4), source_synced_at: observedAt(4), views: 450, reader_replies: null },
  { queue_id: "reply-seed", platform: "threads", brand: "nas", post_id: "preply", published_at: publishedAt(3), source_synced_at: observedAt(3), views: null, reader_replies: 3 },
  { queue_id: "unknown", platform: "threads", brand: "nas", post_id: "punknown", published_at: publishedAt(3), source_synced_at: observedAt(3), views: null, reader_replies: null },
  { queue_id: "too-early", platform: "threads", brand: "nas", post_id: "pearly", published_at: publishedAt(3), source_synced_at: observedAt(3, 71), views: 9999, reader_replies: 9 },
  { queue_id: "wrong-platform", platform: "instagram", brand: "nas", post_id: "pinsta", published_at: publishedAt(4), source_synced_at: observedAt(4), views: 9000, reader_replies: 9 },
];
const results = evaluateThreadSeedMetrics(snapshots, now);
const byQueue = new Map(results.map((item) => [item.queueId, item]));
assert.equal(byQueue.get("candidate")?.brand30dMedianViews, 200);
assert.equal(byQueue.get("candidate")?.qualifiesByViews, true);
assert.equal(byQueue.get("candidate")?.qualifiesByReaderReplies, false);
assert.equal(byQueue.get("reply-seed")?.qualifiesByViews, false, "缺觀看數不補零也不推論門檻");
assert.equal(byQueue.get("reply-seed")?.qualifiesByReaderReplies, true);
assert.equal(byQueue.get("unknown")?.qualifiesByReaderReplies, false, "NULL 留言數保持未知");
assert.equal(byQueue.has("too-early"), false, "不足 72 小時不納入");
assert.equal(byQueue.has("wrong-platform"), false, "只看 Threads");

for (const id of THREADS_STRUCTURE_IDS) {
  const structure = FLOW_STRUCTURES[id];
  const prompt = `${buildSeedFacebookPrompt({ brand: "nas", structureType: id, threadText: "一位主管把每件工作都拿回來自己做，團隊因此等著她。", sourcePostId: "thread-post", readerReplies: 3 })}\n${buildFlowStructureDirective(id, "nas")}`;
  assert.ok(prompt.includes(`【本篇流量結構】${id}`));
  for (const checkpoint of structure.checkpoints) assert.ok(prompt.includes(checkpoint.label), `${id} 提示詞含 ${checkpoint.id}`);
  for (const step of FACEBOOK_REPLY_STEPS) assert.ok(prompt.includes(step));
  for (const question of THREADS_EXAMPLE_QUESTIONS) assert.ok(prompt.includes(question));
  assert.ok(prompt.includes("立場尺度"));
  assert.ok(prompt.includes(`${structure.length[0]} 到 ${structure.length[1]} 字`));
  assert.ok(prompt.includes("不逐句改寫或複製原文"));
}
const baselineFacebookPrompt = buildSeedFacebookPrompt({ brand: "nas", structureType: "J1", threadText: "一位主管把每件工作都拿回來自己做，團隊因此等著她。", sourcePostId: "thread-post", readerReplies: 3 });
assert.equal(createHash("sha256").update(baselineFacebookPrompt).digest("hex"), "84d4477fc9eabb82f7663e996c60c2922efbe6630e8c3ae65e558b25811d0c86", "FB 種子提示必須和 0e4e0f1 逐字相同");
assert.throws(() => buildSeedFacebookPrompt({ brand: "nas", structureType: "J2" as never, threadText: "內容", sourcePostId: "x", readerReplies: null }));
