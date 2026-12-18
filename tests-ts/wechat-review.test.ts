import assert from "node:assert/strict";
import { reviewWechatBlocks } from "../src/lib/wechat-review";
import type { WechatBlock } from "../src/lib/wechat-render";

const original: WechatBlock[] = [
  { type: "p", text: "在这个快速变化的时代，生活有很多声音。" },
  { type: "image", url: "", alt: "波形", prompt: "wave" },
  { type: "h2", text: "先看现象" },
];
const originalText = (original[0].type === "image" ? "" : original[0].text);
const complete = async () => ({ blocks: [{ ...original[0], text: "生活有很多声音。" }, original[1], original[2]], changes: [{ original: originalText, revised: "生活有很多声音。", reason: "去掉时代大帽子" }] });
(async () => {
  const ok = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: original }, complete);
  assert.equal(ok.review_status, "成功");
  assert.equal(ok.review_changes.length, 1);
  const mismatch = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: original }, async () => ({ blocks: [original[0]], changes: [] }));
  assert.equal(mismatch.review_status, "失敗");
  assert.deepEqual(mismatch.body, original);
  const redline = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: original }, async () => ({ blocks: [{ type: "p", text: "这里有能量。" }, original[1], original[2]], changes: [] }));
  assert.equal(redline.review_status, "失敗");
  assert.deepEqual(redline.body, original);
  const protectedBody: WechatBlock[] = [{ type: "p", text: "2000年与个人分析报告，使用信息场分析设备，其作用机制尚未得到科学证实。" }];
  const protectedResult = await reviewWechatBlocks({ title: "标题", digest: "摘要", body: protectedBody }, async () => ({ blocks: [{ type: "p", text: "资料被删掉。" }], changes: [] }));
  assert.equal(protectedResult.review_status, "失敗");
  assert.deepEqual(protectedResult.body, protectedBody);
  console.log("wechat-review 測試通過");
})().catch((error) => { throw error; });
