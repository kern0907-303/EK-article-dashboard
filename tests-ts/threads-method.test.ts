import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  THREADS_EXAMPLE_QUESTIONS, THREADS_HOOK_IDS, THREADS_MASTER_RULES, THREADS_METHOD_VERSION, THREADS_REPLY_STEPS, THREADS_SELECTION_QUESTIONS,
  THREADS_STRUCTURE_IDS, buildThreadsJsonRepairPrompt, buildThreadsLengthRewritePrompt, buildThreadsSelectionPrompt, buildThreadsWritingPrompt, checkThreadsWarnings,
  checkThreadsParagraphs, checkThreadsV2HardRules, sanitizeTopicSummary, threadsLengthRewriteReason, threadsStyleRewriteReasons, threadsStructureSkeleton,
} from "../src/data/skills/threads-method";
import { FLOW_STRUCTURES } from "../src/data/skills/flow-structures";
import { normalizeThreadsReviewAction } from "../src/lib/threads-review-actions";

assert.equal(THREADS_METHOD_VERSION, "threads-direct-v2");
assert.deepEqual([...THREADS_HOOK_IDS], ["challenge", "you", "freeinfo"]);
assert.deepEqual([...THREADS_STRUCTURE_IDS], ["J1", "J3", "D2", "J4", "D1", "C7", "C5"]);
assert.equal(THREADS_SELECTION_QUESTIONS.length, 3);
assert.equal(THREADS_REPLY_STEPS.length, 5);
assert.equal(THREADS_EXAMPLE_QUESTIONS.length, 3);

for (const id of THREADS_STRUCTURE_IDS) {
  const skeleton = threadsStructureSkeleton(id);
  const source = FLOW_STRUCTURES[id];
  assert.equal(skeleton.name, source.name);
  assert.ok(skeleton.opening && skeleton.keySentence && skeleton.closing, `${id} 有三步骨幹`);
  const prompt = buildThreadsWritingPrompt({ brand: "abl", sceneSummary: "她重考兩次仍差一分", structureType: id, hookId: "challenge" });
  assert.ok(prompt.includes(source.name));
  assert.ok(!/標題型|開場型|標題強化|書名|免責句/u.test(prompt), `${id} 提示詞不帶停用規則`);
  assert.ok(prompt.includes("150 到 250 個 Unicode 字元"));
  assert.ok(!prompt.includes("160 到 190 個 Unicode 字元為目標"));
  assert.ok(prompt.includes("分成 3 到 5 段，段落之間空一行"));
  assert.ok(prompt.includes("每段最多 80 個字"));
  assert.ok(prompt.includes("不得使用破折號"));
  assert.ok(prompt.includes("語法正確的 JSON 物件"));
  assert.ok(prompt.includes("challenge（挑戰讀者）"));
  assert.ok(prompt.includes("讀者看完能做什麼"));
  assert.ok(prompt.includes("大師規則"));
  assert.ok(!/book_notes:/u.test(prompt));
}

assert.equal(THREADS_MASTER_RULES.length, 9);
const hookMigration = readFileSync("docs/sql/2026-12-08_threads_hook_metadata.sql", "utf8");
assert.ok(hookMigration.includes("jsonb_build_object('threads_hook_id', v_hook_id)"));
assert.ok(hookMigration.includes("not between 1 and 500"), "品質警示不阻擋、仍保留 Threads 平台字數上限");

assert.equal(threadsLengthRewriteReason(149)?.includes("精簡至 180 到 210 字"), true);
assert.equal(threadsLengthRewriteReason(150), null);
assert.equal(threadsLengthRewriteReason(250), null);
assert.equal(threadsLengthRewriteReason(251)?.includes("超出 150 到 250 字限制"), true);
const lengthRewrite = buildThreadsLengthRewritePrompt({ basePrompt: "原寫作規則", draft: "長文", length: 280 });
assert.ok(lengthRewrite.includes("需重寫"));
const jsonRepair = buildThreadsJsonRepairPrompt({ basePrompt: "原寫作規則", response: "未閉合 JSON" });
assert.ok(jsonRepair.includes("只修正格式"));
assert.ok(jsonRepair.includes("<previous_response>"));

const selection = buildThreadsSelectionPrompt("nas", "她在工作與備考之間反覆失利");
assert.ok(selection.includes("只能選 J1、J3、D2、J4、D1、C7、C5"));
assert.equal(sanitizeTopicSummary("她說「我一定會考過」並 @someone https://example.com"), "她說（原句略）並");

const warnings = checkThreadsWarnings("很多人不是沒努力，是沒停下來。\n我認為先看清代價更重要。\n不是方向錯，是順序亂了。");
assert.equal(warnings.notButIsCount, 2);
assert.equal(warnings.startsManyPeople, true);
assert.equal(warnings.stancePresent, true);
assert.deepEqual(warnings.hits, ["not_but_is_over_once", "many_people_opening"]);
assert.equal(checkThreadsWarnings("有個女生後來換了工作").startsInventedPerson, true);
assert.equal(checkThreadsParagraphs("第一段。\n\n第二段。\n\n第三段。").valid, true);
assert.ok(checkThreadsParagraphs("單一段落沒有空行分隔。").hits.includes("missing_paragraphs"));
assert.ok(checkThreadsParagraphs(["甲".repeat(81), "第二段", "第三段"].join("\n\n")).hits.includes("paragraph_over_80_chars"));
assert.equal(threadsStyleRewriteReasons("不是甲是乙。\n\n不是丙是丁。\n\n第三段。").length, 1);
assert.equal(threadsStyleRewriteReasons("第一段。\n\n第二段。\n\n第三段。").length, 0);
assert.ok(checkThreadsV2HardRules("沒分段的長文，第一句很短。".padEnd(160, "字")).hits.includes("missing_paragraphs"));
const longHook = ["這個開場句超過了規定的二十五個字而且還在繼續說明細節。", "我看過很多這樣的情況。", "寫下今天要做的第一個小步驟。"].join("\n\n");
assert.ok(checkThreadsV2HardRules(longHook).hits.includes("hook_over_25_chars"));
const twoNotIs = ["工作分潤先談清楚。", "不是出資少就沒貢獻，是分工沒有對齊。", "不是合約寫錯，是權責還沒談完。", "列出雙方各自負責的項目。"].join("\n\n");
assert.ok(checkThreadsV2HardRules(twoNotIs).hits.includes("not_but_is_over_once"));
const noBenefitAction = ["分潤爭議很少只關於錢。", "我認為雙方要先說清楚各自期待。", "真正難談的，是彼此怎麼看公平。", "你會怎麼選？"].join("\n\n");
assert.ok(checkThreadsV2HardRules(noBenefitAction).hits.includes("benefit_action_missing"));
const explicitBenefitAction = ["你把他送出門，回頭發現家裡安靜。", "我覺得關係變了，溝通也得跟著調整。", "下次他傳訊息，換成問一件他最近在意的事，問完等他回。", "你最近一次和孩子好好說話是什麼時候？"].join("\n\n");
assert.equal(checkThreadsV2HardRules(explicitBenefitAction).benefitActionFound, true);
assert.equal(checkThreadsWarnings("我不同意這種分潤方式。").stancePresent, true);
assert.equal(normalizeThreadsReviewAction("通過"), "approve");
assert.equal(normalizeThreadsReviewAction("擋下"), "block");
assert.equal(normalizeThreadsReviewAction("修改後通過"), "edit_and_approve");
assert.equal(normalizeThreadsReviewAction("unexpected"), "unexpected");
