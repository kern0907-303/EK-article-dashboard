import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildWritingRulesPrompt, getWritingRuleChecks, WRITING_RULES, WRITING_RULES_VERSION } from "../src/data/skills/writing-rules";
import { buildContentReviewPrompt, buildContentRewritePrompt, buildFacebookContentReviewPrompt, buildThreadsContentReviewPrompt, buildThreadsContentRewritePrompt, findUnsupportedFactStatements, parseContentReview, parseThreadsContentReview, reviewWithRewrites } from "../src/data/skills/threads-content-review";
import { THREADS_COMPARISON_RULE, THREADS_EXAMPLE_QUESTIONS, threadsTargetReader } from "../src/data/skills/threads-method";
import { buildFlowStructureDirective } from "../src/data/skills/flow-structures";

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
assert.ok(reviewPrompt.includes("F1") && reviewPrompt.includes("歷史事件"), "Threads 審稿必查 F1 事實一致");
assert.ok(reviewPrompt.includes("不得使用" ) && reviewPrompt.includes("對比句型"), "審稿 fix 不得產生對比句");
assert.ok(reviewPrompt.includes("不得加入題目沒有的事實"), "審稿 fix 不得新增事實");
assert.ok(reviewPrompt.includes("failedRuleIds 只能列規則庫 ID 的單一代碼"));
assert.ok(reviewPrompt.includes("不只核對專有名詞，也要核對所有新數量、時間長度與統計性說法"));
assert.deepEqual(parseThreadsContentReview('{"pass":false,"failedRuleIds":["H1","H3"],"fix":"改寫第一句"}'), {
  pass: false, failedRuleIds: ["H1", "H3"], fix: "改寫第一句",
});
assert.equal(parseThreadsContentReview("not JSON").pass, false, "審稿格式錯誤時保守標記失敗");
assert.equal(parseContentReview('審稿結果如下：```json\n{"pass":true,"failedRuleIds":[],"fix":"通過。"}\n```').pass, true, "JSON 前後有說明文字時仍可安全解析");
assert.deepEqual(parseContentReview('{"pass":false,"failedRuleIds":["F1","COMP"],"fix":"刪掉新增事實原句"}', "facebook").failedRuleIds, ["F1", "COMP"]);
assert.deepEqual(parseContentReview('{"pass":false,"failedRuleIds":["H1／H3","X1–X3"],"fix":"逐項修正"}').failedRuleIds, ["H1", "H3", "X1", "X2", "X3"], "合併的必查 ID 需展開為單一規則代碼");
assert.ok(!parseContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"不是重寫方式不對，而是要補真實案例。"}').fix.includes("不是"), "違反限制的審稿 fix 必須替換成安全修改方向");
assert.deepEqual(findUnsupportedFactStatements("未來三十天的資金如何流動。多數人都只看月底餘額。", "應收款和預計入帳日、庫存、固定成本和付款日。"), ["未來三十天的資金如何流動。", "多數人都只看月底餘額。"]);
assert.deepEqual(findUnsupportedFactStatements("今天做一件事，把兩件事寫下來；利潤摸不到現金。", "今天就能做一件事。"), [], "流程數字和「不到」等一般用語不應當成統計");
assert.deepEqual(findUnsupportedFactStatements("把每一筆列出，標註哪一天收進來。", "應收款和預計入帳日。"), [], "「哪一天」是未知日期欄位，不是新增數字");
assert.deepEqual(findUnsupportedFactStatements("九月離家上大學，兩個月後開始獨立。", "今年九月兒子離家上大學，兩個月後明顯獨立。"), [], "題目已提供的時間數字不應被誤判");

const facebookReviewPrompt = buildFacebookContentReviewPrompt({
  brand: "i8", brandName: "初八企業顧問", source: "【不引用】只談應收款、庫存和固定成本。",
  post: "1897 年有兩間工廠。", contrastCount: 3,
});
for (const { id, title, check } of getWritingRuleChecks("facebook")) {
  assert.ok(facebookReviewPrompt.includes(`${id} ${title}：${check}`), `FB 審稿提示詞要含 ${id} 的 check 欄位`);
}
for (const required of ["H1／H3", "H6", "V2／V3", "X1–X3", "T5", "F1", "COMP"]) assert.ok(facebookReviewPrompt.includes(required));
assert.ok(facebookReviewPrompt.includes("台灣 5 到 50 人企業主"));
assert.ok(facebookReviewPrompt.includes("1897") && facebookReviewPrompt.includes("明確標示為「假設」"));
assert.ok(facebookReviewPrompt.includes("已由程式計數：3 次"));
const fbRewritePrompt = buildContentRewritePrompt({
  platform: "facebook", basePrompt: "原題目", post: "1897 年兩間工廠倒閉。", review: { pass: false, failedRuleIds: ["F1", "COMP"], fix: "原句：『1897 年兩間工廠倒閉。』刪除新增情節，改用讀者處境開場。" },
});
assert.ok(fbRewritePrompt.includes("F1：") && fbRewritePrompt.includes("COMP："));
assert.ok(fbRewritePrompt.includes("不新增對比句") && fbRewritePrompt.includes("不加入題目／摘要沒有的事實"));
const noCitationFlow = buildFlowStructureDirective("J1", "i8", { noCitationStory: true });
assert.ok(noCitationFlow.includes("只能明確標示為「假設」情境"));
assert.ok(noCitationFlow.includes("題目未提供素材就省略故事步驟"));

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
assert.ok(rewritePrompt.includes("第一段是單句鉤子，最多 25 字"));
assert.ok(rewritePrompt.includes(THREADS_COMPARISON_RULE));
assert.ok(rewritePrompt.includes("僅修這些問題") && rewritePrompt.includes("不新增對比句"));

async function verifyMockReviewRewritesOnce() {
  let reviewCalls = 0;
  let rewriteCalls = 0;
  const events: string[] = [];
  const mockPassingReview = { pass: true, failedRuleIds: [], fix: "全部通過。" };
  const result = await reviewWithRewrites({
    post: ablDec8,
    maxRewrites: 2,
    hardCheck: (post) => { events.push("hard:" + post); return []; },
    review: async (post) => {
      reviewCalls += 1;
      events.push("review:" + post);
      return reviewCalls === 1 ? mockFailedReview : mockPassingReview;
    },
    rewrite: async ({ review, post, mode }) => {
      rewriteCalls += 1;
      events.push("rewrite:" + mode);
      assert.deepEqual(review.failedRuleIds, ["H1", "H3"]);
      assert.equal(post, ablDec8);
      return "修正後的 ABL 正文";
    },
  });
  assert.equal(reviewCalls, 2, "重寫後必須再做一次模型內容審稿");
  assert.equal(rewriteCalls, 1, "H1/H3 失敗會觸發一次內容重寫");
  assert.equal(result.reviewPass, false);
  assert.deepEqual(result.reviewFailedRuleIds, ["H1", "H3"]);
  assert.equal(result.finalReviewPass, true);
  assert.deepEqual(result.finalFailedRuleIds, [], "final_failed_rule_ids 取最終稿審查結果");
  assert.equal(result.rewriteCount, 1);
  assert.equal(result.reviewHistory.length, 2, "初審與重寫後審稿都保留為試稿紀錄");
  assert.equal(result.reviewHistory[0].post, ablDec8);
  assert.equal(result.reviewHistory[1].review.pass, true);
  assert.deepEqual(events, ["hard:" + ablDec8, "review:" + ablDec8, "rewrite:content", "hard:修正後的 ABL 正文", "review:修正後的 ABL 正文"]);
  assert.equal(result.post, "修正後的 ABL 正文");
}

async function verifyFinalReviewRunsAfterSecondRewrite() {
  let reviewCalls = 0;
  let rewriteCalls = 0;
  const result = await reviewWithRewrites({
    post: "初稿", maxRewrites: 2, hardCheck: () => [],
    review: async () => {
      reviewCalls += 1;
      return reviewCalls < 3
        ? { pass: false, failedRuleIds: ["H1"], fix: "修正第一句。" }
        : { pass: true, failedRuleIds: [], fix: "通過。" };
    },
    rewrite: async ({ post }) => { rewriteCalls += 1; return post + "-修"; },
  });
  assert.equal(rewriteCalls, 2);
  assert.equal(reviewCalls, 3, "第二次重寫之後仍須完成最終審稿");
  assert.equal(result.finalReviewPass, true);
  assert.equal(result.rewriteCount, 2);
  assert.equal(result.reviewHistory.length, 3, "第二次重寫後的最終審稿也要記錄");
}

const autoGenerateSource = readFileSync("src/lib/auto-generate.ts", "utf8");
assert.ok(autoGenerateSource.includes('buildWritingRulesPrompt("facebook")'), "FB 主稿提示詞接入規則庫");
assert.ok(autoGenerateSource.includes("buildFacebookContentReviewPrompt"), "FB 主稿接上內容審稿");
assert.ok(autoGenerateSource.includes("noCitationStory: /【不引用】/u.test(prompt)"), "不引用例外加在 flow structure 生成指令");
assert.ok(autoGenerateSource.includes("const reviewSource = prompt;"), "FB 的 F1 只能以題目 prompt 作為事實依據");
const tickSource = readFileSync("src/app/api/auto-pipeline/tick/route.ts", "utf8");
assert.ok(tickSource.indexOf("if (blockedReason)") < tickSource.indexOf("const callEnqueue ="), "FB 審稿未通過時，現有 manual 分支早於排程 enqueue");
assert.ok(tickSource.includes('status: "manual"') && tickSource.includes("blockedReason"));
const migration = readFileSync("docs/sql/2026-12-09_threads_writing_rules_metadata.sql", "utf8");
for (const key of ["threads_hook_id", "writing_rules_version", "review_pass", "review_failed_rule_ids", "final_failed_rule_ids", "rewrite_count"]) {
  assert.ok(migration.includes(`'${key}'`), `migration 只擴充 experiment_json 的必要欄位 ${key}`);
}
const finalReviewMigration = readFileSync("docs/sql/2026-12-09_threads_final_review_metadata.sql", "utf8");
assert.ok(finalReviewMigration.includes("'final_review_pass', p_qa_json->'final_review_pass'"));
assert.ok(finalReviewMigration.includes("'threads_hook_id', v_hook_id"), "v2.2 migration 保留 threads_hook_id");
void verifyMockReviewRewritesOnce()
  .then(verifyFinalReviewRunsAfterSecondRewrite)
  .then(() => console.log("writing rules and content review tests passed"))
  .catch((error) => { console.error(error); process.exitCode = 1; });
