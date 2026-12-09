import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildWritingRulesPrompt, getWritingRuleChecks, WRITING_RULES, WRITING_RULES_VERSION } from "../src/data/skills/writing-rules";
import { buildThreadsContentReviewPrompt, buildThreadsContentRewritePrompt, parseThreadsContentReview, reviewAndRewriteThreadsContent } from "../src/data/skills/threads-content-review";
import { THREADS_EXAMPLE_QUESTIONS, threadsTargetReader } from "../src/data/skills/threads-method";

const expectedIds = [
  "W1", "W2", "W3", "H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "H9",
  "K1", "K2", "K3", "K4", "K5", "K6", "A1", "A2", "A3", "A4", "A5",
  "V1", "V2", "V3", "V4", "V5", "V6", "P1", "P2", "P3", "P4",
  "C1", "C2", "C3", "C4", "C5", "C6", "T1", "T2", "T3", "T4", "T5",
  "X1", "X2", "X3", "X4", "X5", "R1", "R2",
];
assert.equal(WRITING_RULES_VERSION, "writing-rules-v1");
assert.deepEqual(WRITING_RULES.map((rule) => rule.id), expectedIds);
assert.equal(WRITING_RULES.length, 51);
assert.deepEqual(WRITING_RULES.find((rule) => rule.id === "H9")?.platforms, ["threads"]);
assert.deepEqual(WRITING_RULES.filter((rule) => rule.id !== "H9").every((rule) => rule.platforms.includes("threads") && rule.platforms.includes("facebook")), true);
assert.deepEqual(WRITING_RULES.filter((rule) => rule.inPrompt).map((rule) => rule.id).includes("R1"), false);
assert.deepEqual(WRITING_RULES.filter((rule) => rule.inPrompt).map((rule) => rule.id).includes("R2"), false);
assert.deepEqual(WRITING_RULES.filter((rule) => !rule.inPrompt).map((rule) => rule.id), ["R1", "R2"]);

const threadsRules = buildWritingRulesPrompt("threads");
const facebookRules = buildWritingRulesPrompt("facebook");
const threadsPrompt = threadsRules.join("\n");
const facebookPrompt = facebookRules.join("\n");
for (const rule of WRITING_RULES.filter((item) => item.inPrompt && item.platforms.includes("threads"))) {
  assert.ok(threadsPrompt.includes(`${rule.id} `), `Threads 提示詞要含 ${rule.id}`);
}
for (const rule of WRITING_RULES.filter((item) => item.inPrompt && item.platforms.includes("facebook"))) {
  assert.ok(facebookPrompt.includes(`${rule.id} `), `FB 提示詞要含 ${rule.id}`);
}
assert.ok(!facebookPrompt.includes("H9 "), "H9 僅適用 Threads");
assert.ok(!threadsPrompt.includes("R1 ") && !threadsPrompt.includes("R2 "));
assert.ok(!facebookPrompt.includes("R1 ") && !facebookPrompt.includes("R2 "));
assert.equal(threadsRules.filter((line) => /^【/u.test(line)).length, 7);
assert.equal(facebookRules.filter((line) => /^【/u.test(line)).length, 7);
assert.ok(!threadsPrompt.includes("book_notes:") && !threadsPrompt.includes("〔B"), "提示詞不帶書名來源代號");

const reviewPrompt = buildThreadsContentReviewPrompt({ brand: "abl", sceneSummary: "連考兩次都差一點", post: "一篇測試正文" });
for (const { id, title, check } of getWritingRuleChecks("threads")) {
  assert.ok(reviewPrompt.includes(`${id} ${title}：${check}`), `審稿提示詞要含 ${id} 的 check 欄位`);
}
for (const required of ["H1／H3", "H6", "A3", "V2／V3", "例子三問", "X1–X3", "T5"]) assert.ok(reviewPrompt.includes(required));
for (const question of THREADS_EXAMPLE_QUESTIONS) assert.ok(reviewPrompt.includes(question));
assert.ok(reviewPrompt.includes(threadsTargetReader("abl")));
assert.ok(reviewPrompt.includes("以題目常見直覺作審稿判斷"), "沒有留言文本時，A3 不應假稱看過留言");
assert.ok(reviewPrompt.includes("這篇可以跳過／先不用看") && reviewPrompt.includes("必列 H1 和 H3"), "明確勸目標讀者跳過時必須判 H1/H3 失敗");
assert.ok(reviewPrompt.includes("題目沒提供的年齡、數字、人物身分細節或因果"), "例子查核必須抓出題目未提供的具體事實");
assert.deepEqual(parseThreadsContentReview('{"pass":false,"failedRuleIds":["H1","H3"],"fix":"改寫第一句"}'), {
  pass: false, failedRuleIds: ["H1", "H3"], fix: "改寫第一句",
});
assert.equal(parseThreadsContentReview("not JSON").pass, false, "審稿格式錯誤時保守標記失敗");

const ablDec8 = [
  "讀書時數已經夠多的人，這篇可以跳過。",
  "連考兩次、每次只差一點的人，留言幾乎都在推薦更有效的讀法。我的判斷是：這個方向很可能走錯了。",
  "差一點落榜，不一定是內容沒背熟。高壓狀態下，大腦提取記憶的效率本來就會下降。書桌前記住的，考場上不一定叫得出來。",
  "今天睡前花三分鐘，把最緊繃的一個念頭寫下來，不用解決，只是讓它離開腦子。這樣大腦才有空間在睡眠中整理記憶。",
  "你覺得差的是讀書量，還是當下提取的狀態？",
].join("\n\n");
const mockFailedReview = { pass: false, failedRuleIds: ["H1", "H3"], fix: "改掉排除讀者的第一句，直接寫出備考者正在經歷的處境。" };
const rewritePrompt = buildThreadsContentRewritePrompt({ basePrompt: "既有寫作提示詞", post: ablDec8, review: mockFailedReview });
assert.ok(rewritePrompt.includes(mockFailedReview.fix));
assert.ok(rewritePrompt.includes("H1 第一句的唯一任務是讓人讀第二句"));
assert.ok(rewritePrompt.includes("H3 讓對的人覺得「在講我」"));
assert.ok(rewritePrompt.includes("第一句不用賣東西"));
assert.ok(rewritePrompt.includes("開頭點名處境"));
assert.ok(rewritePrompt.includes("第一句不超過 25 字"));
assert.ok(rewritePrompt.includes("對比句型（不是"));

async function verifyMockReviewRewritesOnce() {
  let reviewCalls = 0;
  let rewriteCalls = 0;
  const result = await reviewAndRewriteThreadsContent({
    post: ablDec8,
    review: async (post) => {
      reviewCalls += 1;
      assert.equal(post, ablDec8);
      return mockFailedReview;
    },
    rewrite: async (review) => {
      rewriteCalls += 1;
      assert.deepEqual(review.failedRuleIds, ["H1", "H3"]);
      return "修正後的 ABL 正文";
    },
  });
  assert.equal(reviewCalls, 1, "一次模型內容審稿");
  assert.equal(rewriteCalls, 1, "H1/H3 失敗會觸發一次內容重寫");
  assert.equal(result.reviewPass, false);
  assert.deepEqual(result.reviewFailedRuleIds, ["H1", "H3"]);
  assert.deepEqual(result.finalFailedRuleIds, ["H1", "H3"], "重寫後未再審稿，失敗項保留待人工確認");
  assert.equal(result.rewriteAttempted, true);
  assert.equal(result.post, "修正後的 ABL 正文");
}

const autoGenerateSource = readFileSync("src/lib/auto-generate.ts", "utf8");
assert.ok(autoGenerateSource.includes('buildWritingRulesPrompt("facebook")'), "FB 主稿提示詞接入規則庫");
const migration = readFileSync("docs/sql/2026-12-09_threads_writing_rules_metadata.sql", "utf8");
for (const key of ["threads_hook_id", "writing_rules_version", "review_pass", "review_failed_rule_ids", "final_failed_rule_ids", "rewrite_count"]) {
  assert.ok(migration.includes(`'${key}'`), `migration 只擴充 experiment_json 的必要欄位 ${key}`);
}
void verifyMockReviewRewritesOnce()
  .then(() => console.log("writing rules and content review tests passed"))
  .catch((error) => { console.error(error); process.exitCode = 1; });
