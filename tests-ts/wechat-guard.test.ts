import assert from "node:assert/strict";
import { checkWechatGuard, type WechatGuardArticle } from "../src/lib/wechat-guard";
import type { WechatBlock } from "../src/lib/wechat-render";

const PREFIX = "https://wbbnjasjyfuatkvnoogi.supabase.co/storage/v1/object/public/social-images/wechat/";
const baseBlocks: WechatBlock[] = [{ type: "p", text: "一段正常的简体中文内容。" }, { type: "image", url: `${PREFIX}body.jpg`, alt: "共振场景", prompt: "scene" }];
const base: WechatGuardArticle = {
  title: "从共振看见判断习惯",
  digest: "一段关于共振与日常判断的简短摘要。",
  body: baseBlocks,
  coverUrl: `${PREFIX}cover.jpg`,
};
const okHtml = "<section style=\"padding:0 8px\"><p>正常内容</p></section>";
const blocked = (text: string) => checkWechatGuard({ ...base, body: [{ type: "p", text }] }, okHtml, { publicImagePrefix: PREFIX });

for (const word of ["算命", "运势", "占卜", "风水", "脉轮", "灵魂", "能量", "量子", "疗愈", "诊断", "治疗", "疗效", "保证", "准确率", "百分百", "全网第一", "行业第一", "最有效", "科学证明", "物理检测", "频率能改变", "艾伯林", "ABL", "NAS", "初八", "TimeWaver", "待补", "TODO", "—"]) {
  assert.equal(blocked(`这段文字包含${word}。`).passed, false, `应挡下 ${word}`);
}

assert.equal(blocked("不能替代治疗，内容只讨论生活观察。").passed, true);
assert.equal(blocked("尚未得到科学证实，只把物理现象当成比喻。").passed, true);
assert.equal(blocked("最近第一次听见共振频率这个词。").passed, true);
assert.equal(blocked("不是玄学，能治疗焦虑。").passed, false, "跨分句的否定不能放行后面的医疗词");
assert.equal(blocked("NASA 的任务资料与本文无关。").passed, true, "NASA 不应命中 NAS");
assert.equal(blocked("你之所以卡住，是因为一直用旧规则判断。 ").passed, false, "描述读者卡住必须挡下");
assert.equal(blocked("但那不是唯一的版本。").passed, true, "否定句中的唯一应豁免");
const uniqueBlocked = blocked("唯一的方法就是这样。");
assert.equal(uniqueBlocked.passed, false, "没有否定的唯一仍要挡下");
assert.equal(uniqueBlocked.blockers.find((hit) => hit.word === "唯一")?.sentence, "唯一的方法就是这样。", "命中要保留完整原句");
assert.equal(blocked("但这不是保证结果。").passed, true, "否定句中的保证应豁免");
const indexed = blocked("这一段有能量红线。");
assert.equal(indexed.blockers.find((hit) => hit.field === "body")?.blockIndex, 0, "正文红线要带区块位置");
assert.equal(checkWechatGuard({ ...base, title: "" }, okHtml, { publicImagePrefix: PREFIX }).passed, false);
assert.equal(checkWechatGuard({ ...base, title: "字".repeat(33) }, okHtml, { publicImagePrefix: PREFIX }).passed, false);
assert.equal(checkWechatGuard({ ...base, coverUrl: "https://evil.example/cover.jpg" }, okHtml, { publicImagePrefix: PREFIX }).passed, false);
assert.equal(checkWechatGuard(base, "x".repeat(20_000), { publicImagePrefix: PREFIX }).passed, false);

console.log("wechat-guard 測試通過");
