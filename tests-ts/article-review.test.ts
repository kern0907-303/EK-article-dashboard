import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reviewArticle, sanitizeArticleReview } from "../src/lib/article-review";

const nas = "在這個快速變化的時代，NAS 服務日期 2026-12-20，價格 NT$2,800，詳見 https://example.com/a——總的來說。";
const nasResult = sanitizeArticleReview(
  { brand: "NAS", platform: "facebook", article: nas },
  {
    final: "NAS 服務日期 2026-12-20，價格 NT$2,800，詳見 https://example.com/a，這段保留。",
    changes: [{ original: "在這個快速變化的時代", reason: "公式化開場", revised: "" }],
    needs_confirm: [],
  },
);
assert.equal(nasResult.review_status, "成功");
assert.ok(!/[———─–]/u.test(nasResult.final));
assert.ok(nasResult.final.includes("2026-12-20") && nasResult.final.includes("NT$2,800") && nasResult.final.includes("https://example.com/a"));

const abl = sanitizeArticleReview(
  { brand: "ABL", platform: "facebook", article: "ABL 內文" },
  { final: "**ABL 內文**（故事情境為示意）", changes: [], needs_confirm: [] },
);
assert.equal(abl.review_status, "成功");
assert.ok(!abl.final.includes("**") && !abl.final.includes("故事情境為示意"));
assert.ok(abl.review_needs_confirm.some((item) => item.includes("故事情境為示意")));

const i8Text = "初八企業顧問今天談現金流。";
const i8 = sanitizeArticleReview({ brand: "I8", platform: "facebook", article: i8Text }, { final: i8Text, changes: [], needs_confirm: [] });
assert.equal(i8.final, i8Text);
assert.deepEqual(i8.review_changes, []);

const invalid = sanitizeArticleReview(
  { brand: "NAS", platform: "facebook", article: nas },
  { final: "NAS 服務內容已改寫。", changes: [], needs_confirm: [] },
);
assert.equal(invalid.review_status, "無效");
assert.equal(invalid.final, nas);
assert.ok(invalid.review_needs_confirm.some((item) => item.includes("2026-12-20")));

let calls = 0;
const run = async () => {
const reviewed = await reviewArticle(
  { brand: "NAS", platform: "facebook", article: nas },
  async () => {
    calls += 1;
    return JSON.stringify({ final: "NAS 服務日期 2026-12-20，價格 NT$2,800，詳見 https://example.com/a。", changes: [], needs_confirm: [] });
  },
);
assert.equal(calls, 1);
assert.equal(reviewed.review_status, "成功");

let parseCalls = 0;
const failed = await reviewArticle(
  { brand: "I8", platform: "facebook", article: i8Text },
  async () => { parseCalls += 1; return "這不是 JSON"; },
);
assert.equal(parseCalls, 2);
assert.equal(failed.review_status, "失敗");
assert.equal(failed.final, i8Text);

const prompt = readFileSync("src/data/skills/article-review-prompt.md", "utf8");
assert.ok(prompt.includes('"needs_confirm"'));
assert.ok(prompt.includes("不准用「卡」形容讀者的狀態"));
const migration = readFileSync("docs/sql/2026-12-18_article_review.sql", "utf8");
for (const field of ["original_text", "review_changes", "review_needs_confirm", "review_status"]) assert.ok(migration.includes(field), `${field} 要由 migration 新增`);
const auto = readFileSync("src/lib/auto-generate.ts", "utf8");
const tick = readFileSync("src/app/api/auto-pipeline/tick/route.ts", "utf8");
const chat = readFileSync("src/app/api/chat/route.ts", "utf8");
const workspace = readFileSync("src/components/WorkspaceBoard.tsx", "utf8");
const pipelinePage = readFileSync("src/app/auto-pipeline/page.tsx", "utf8");
const reviewLib = readFileSync("src/lib/article-review.ts", "utf8");
const modelFallback = readFileSync("src/lib/social-image-server.ts", "utf8");
assert.ok(auto.includes("reviewArticle({"));
assert.ok(tick.includes("articleReview.review_status"));
assert.ok(chat.includes("platform === \"facebook\"") && chat.includes("reviewArticle({"));
assert.ok(workspace.includes("review_changes: reviewChanges"), "改回原文要保留審稿紀錄");
assert.ok(pipelinePage.includes("withoutReview"), "帶稿到主工作區要清除上一篇審稿紀錄");
assert.ok(reviewLib.includes("completeText"), "審稿要走現有文字模型共用函式");
assert.ok(modelFallback.includes("anthropicKey") && modelFallback.includes("openaiKey"), "Claude 失敗時要保留 GPT 回退");
assert.equal(sanitizeArticleReview(
  { brand: "NAS", platform: "facebook", article: "#生命數字 #自我探索" },
  { final: "#生命數字 #自我探索", changes: [], needs_confirm: [] },
).final, "#生命數字 #自我探索");

console.log("article review tests passed");
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
