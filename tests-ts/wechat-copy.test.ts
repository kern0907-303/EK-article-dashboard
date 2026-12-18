import assert from "node:assert/strict";
import { buildWechatCopyHtml, buildWechatCopyText, checkWechatCopyGuard, getWechatImageDownloads } from "../src/lib/wechat-copy";
import { renderWechatHtml, type WechatBlock } from "../src/lib/wechat-render";

const blocks: WechatBlock[] = [
  { type: "p", text: "这一段说明。" },
  { type: "key", text: "重点是 **先看规则**。" },
  { type: "image", url: "https://cdn.example/first.png", alt: "第一张图", prompt: "first" },
  { type: "h2", text: "下一步" },
  { type: "image", url: "https://cdn.example/second.jpg", alt: "第二张图", prompt: "second" },
];

const html = buildWechatCopyHtml(blocks);
assert.equal(html, renderWechatHtml(blocks), "复制用 HTML 必须等于 renderWechatHtml 输出");
assert.ok(buildWechatCopyText(blocks).includes("这一段说明。"));
assert.ok(buildWechatCopyText(blocks).includes("第一张图"));

const hits = checkWechatCopyGuard("标题", "摘要", [{ type: "p", text: "读者卡住的地方会反复出现。" }]);
assert.ok(hits.some((hit) => hit.word === "卡住"), "复制前要先跑微信红线检查");

assert.deepEqual(getWechatImageDownloads("https://cdn.example/cover.png", blocks), [
  { url: "https://cdn.example/cover.png", filename: "cover.jpg" },
  { url: "https://cdn.example/first.png", filename: "01.jpg" },
  { url: "https://cdn.example/second.jpg", filename: "02.jpg" },
]);
assert.deepEqual(getWechatImageDownloads(null, [{ type: "p", text: "没有图片" }]), []);

console.log("wechat-copy 測試通過");
