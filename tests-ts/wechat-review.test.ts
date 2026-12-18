import assert from "node:assert/strict";
import { reviewWechatBlocks } from "../src/lib/wechat-review";
import type { WechatBlock } from "../src/lib/wechat-render";

const sourceText = "在这个快速变化的时代，生活有很多声音。".repeat(80);
const revisedText = "生活有很多声音。".repeat(200);
const original: WechatBlock[] = [
  { type: "p", text: sourceText },
  { type: "image", url: "", alt: "波形", prompt: "wave" },
  { type: "h2", text: "先看现象" },
];
const originalText = (original[0].type === "image" ? "" : original[0].text);
const complete = async (...args: unknown[]) => { const [, user, , maxTokens, timeout] = args; assert.ok(typeof user === "string" && user.includes("guard_violations")); assert.equal(maxTokens, 12000); assert.deepEqual(timeout, { anthropic: 100_000, openai: 40_000, gemini: 40_000, total: 110_000 }); return { blocks: [{ ...original[0], text: revisedText }, original[1], original[2]], changes: [{ original: originalText, revised: revisedText, reason: "去掉时代大帽子" }] }; };
(async () => {
  const ok = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: original }, complete);
  assert.equal(ok.review_status, "成功");
  assert.equal(ok.review_changes.length, 1);
  const mismatch = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: original }, async () => ({ blocks: [original[0]], changes: [] }));
  assert.equal(mismatch.review_status, "失敗");
  assert.deepEqual(mismatch.body, original);
  const redline = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: original }, async () => ({ blocks: [{ type: "p", text: "这里有能量。".repeat(250) }, original[1], original[2]], changes: [] }));
  assert.equal(redline.review_status, "失敗");
  assert.deepEqual(redline.body, original);
  const redlineOriginal: WechatBlock[] = [{ type: "p", text: "这里有能量。".repeat(250) }];
  const redlineFixed = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: redlineOriginal }, async (_system, user) => { assert.ok(user?.includes("以下句子含禁用词")); return { blocks: [{ type: "p", text: "这里有影响。".repeat(250) }], changes: [] }; });
  assert.equal(redlineFixed.review_status, "成功");
  assert.ok(redlineFixed.review_changes.some((item) => item.reason.includes("移除禁用词：能量")));
  const protectedBody: WechatBlock[] = [{ type: "p", text: "2000年与个人分析报告，使用信息场分析设备，其作用机制尚未得到科学证实。" }];
  const protectedResult = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: protectedBody }, async () => ({ blocks: [{ type: "p", text: "资料被删掉。" }], changes: [] }));
  assert.equal(protectedResult.review_status, "失敗");
  assert.deepEqual(protectedResult.body, protectedBody);
  const shortOriginal: WechatBlock[] = [{ type: "p", text: "原文".repeat(714) }];
  const shortPass = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: shortOriginal }, async () => ({ blocks: [{ type: "p", text: "改稿".repeat(700) }], changes: [] }));
  assert.equal(shortPass.review_status, "成功", "原文 1428 字時，審後 1400 字應通過");
  const shortFail = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: shortOriginal }, async () => ({ blocks: [{ type: "p", text: "改稿".repeat(650) }], changes: [] }));
  assert.equal(shortFail.review_status, "失敗", "原文 1428 字時，審後 1300 字應失敗");
  console.log("wechat-review 測試通過");
})().catch((error) => { throw error; });
