import assert from "node:assert/strict";
import { renderWechatHtml, type WechatBlock } from "../src/lib/wechat-render";

const blocks: WechatBlock[] = [
  { type: "p", text: '第一段 <script>alert("x")</script>。' },
  { type: "h2", text: "小标题" },
  { type: "key", text: "重点是 **先看事实**。" },
  { type: "image", url: "https://example.com/old.jpg", alt: '图片"说明', prompt: "a quiet room" },
  { type: "cta", text: "欢迎留下你的观察。" },
];

const html = renderWechatHtml(blocks);
assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"));
assert.ok(html.includes("<strong><span leaf=\"\">先看事实</span></strong>"));
assert.ok(html.includes("alt=\"图片&quot;说明\""));
assert.ok(!html.includes("<script"));
assert.ok(!html.includes("<div") && !html.includes("<h1") && !html.includes("<h2") && !html.includes("class="));
assert.ok(!html.includes("<style") && !html.includes("<a "));

const imageReplaced = renderWechatHtml(blocks, { imageUrls: { 0: "https://bucket.example/new.jpg" } });
assert.ok(imageReplaced.includes("https://bucket.example/new.jpg"));
assert.ok(!imageReplaced.includes("https://example.com/old.jpg"));
assert.ok(!/\n|\r/.test(html), "標籤之間不能有換行");

console.log("wechat-render 測試通過");
