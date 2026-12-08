import assert from "node:assert/strict";
import {
  THREADS_EXAMPLE_QUESTIONS, THREADS_METHOD_VERSION, THREADS_REPLY_STEPS, THREADS_SELECTION_QUESTIONS,
  THREADS_STRUCTURE_IDS, buildThreadsJsonRepairPrompt, buildThreadsLengthRewritePrompt, buildThreadsSelectionPrompt, buildThreadsWritingPrompt, checkThreadsWarnings,
  checkThreadsParagraphs, sanitizeTopicSummary, threadsLengthRewriteReason, threadsStyleRewriteReasons, threadsStructureSkeleton,
} from "../src/data/skills/threads-method";
import { FLOW_STRUCTURES } from "../src/data/skills/flow-structures";
import { normalizeThreadsReviewAction } from "../src/lib/threads-review-actions";

assert.equal(THREADS_METHOD_VERSION, "threads-direct-v1");
assert.deepEqual([...THREADS_STRUCTURE_IDS], ["J1", "J3", "D2", "J4", "D1", "C7", "C5"]);
assert.equal(THREADS_SELECTION_QUESTIONS.length, 3);
assert.equal(THREADS_REPLY_STEPS.length, 5);
assert.equal(THREADS_EXAMPLE_QUESTIONS.length, 3);

for (const id of THREADS_STRUCTURE_IDS) {
  const skeleton = threadsStructureSkeleton(id);
  const source = FLOW_STRUCTURES[id];
  assert.equal(skeleton.name, source.name);
  assert.ok(skeleton.opening && skeleton.keySentence && skeleton.closing, `${id} 有三步骨幹`);
  const prompt = buildThreadsWritingPrompt({ brand: "abl", sceneSummary: "她重考兩次仍差一分", structureType: id });
  assert.ok(prompt.includes(source.name));
  assert.ok(!/標題型|開場型|標題強化|書名|免責句/u.test(prompt), `${id} 提示詞不帶停用規則`);
  assert.ok(prompt.includes("150 到 250 字"));
  assert.ok(prompt.includes("160 到 190 個 Unicode 字元為目標"));
  assert.ok(prompt.includes("分成 3 到 5 段，段落之間空一行"));
  assert.ok(prompt.includes("每段最多 80 個 Unicode 字元"));
  assert.ok(prompt.includes("不得使用破折號"));
  assert.ok(prompt.includes("語法正確的 JSON 物件"));
}

assert.equal(threadsLengthRewriteReason(149)?.includes("精簡至 180 到 210 字"), true);
assert.equal(threadsLengthRewriteReason(150), null);
assert.equal(threadsLengthRewriteReason(250), null);
assert.equal(threadsLengthRewriteReason(251)?.includes("超出 150 到 250 字限制"), true);
const lengthRewrite = buildThreadsLengthRewritePrompt({ basePrompt: "原寫作規則", draft: "長文", length: 280 });
assert.ok(lengthRewrite.includes("目標 160 到 190 個字元"));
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
assert.equal(normalizeThreadsReviewAction("通過"), "approve");
assert.equal(normalizeThreadsReviewAction("擋下"), "block");
assert.equal(normalizeThreadsReviewAction("修改後通過"), "edit_and_approve");
assert.equal(normalizeThreadsReviewAction("unexpected"), "unexpected");
