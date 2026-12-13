import assert from "node:assert/strict";
import { checkErickRules, E1_CARD_WHITELIST, ERICK_OPENERS, ERICK_RULES_VERSION, erickHardIssues, erickMinorTitles, erickRuleMetadata } from "../src/data/skills/erick-corrections";
import { checkThreadsV2HardRules, threadsStyleRewriteReasons } from "../src/data/skills/threads-method";
import { classifyFinalReviewSeverity, reviewWithRewrites } from "../src/data/skills/threads-content-review";
import { checkNumerologyText } from "../src/data/skills/numerology-compare";
import { gateBlockers, runQualityGate } from "../src/lib/quality-gate";
import { readFileSync, readdirSync } from "node:fs";

const article = `你可能已經感覺到，手上的事越來越多，但職務從來沒有跟著調整。

家族企業裡，老闆家的人和外人，工作量從來不是照職務分的。議價叫貨這些事落在誰身上，答案很清楚。我認為這個結構本來就不打算改。

卡住的地方在這裡：你一直在用「表現更好」去解一道身分已經定了的題。再拚，題目還是一樣。

今天可以做一件事：把這週做的工作列出來，旁邊標一欄「原本是誰的職責」。看完那張紙，你會比較清楚自己在替誰承擔。

離開，是把力氣留給答得出來的題目。`;
const hits = (text: string, brand = "nas") => checkErickRules(text, brand).hits;
const sentence = "卡住的地方在這裡：你一直在用「表現更好」去解一道身分已經定了的題。";
assert.deepEqual(hits(article), [{ id: "E1-stuck", word: "卡住", sentence, level: "major" }]);
assert.ok(threadsStyleRewriteReasons(article).some(reason => reason.includes("命中原句：" + sentence)));
for (const sample of [
  "換了工作、換了城市，最後卡住的地方還是很像。",
  "從「你為什麼一直卡在同一個地方」講起。",
]) assert.deepEqual(erickHardIssues(hits(sample)), ["erick_rule:E1-stuck"]);
const opening = "大多數人說「先愛自己」，我認為那句話沒錯。";
assert.deepEqual(hits(opening), [{ id: "E3-opener", word: "大多數人", sentence: opening, level: "major" }]);
assert.deepEqual(hits("卡點五型自我檢查"), []);
assert.deepEqual(hits("用卡點五型自我檢查。結果仍然卡點。").map(hit => hit.word), ["卡點"]);
const negated = "生命數字不是告訴你命運已經注定。";
const assertion = "你注定會遇到這種人。";
assert.deepEqual(hits(negated), [{ id: "B-nas", word: "注定", sentence: negated, level: "minor" }]);
assert.deepEqual(hits(assertion), [{ id: "B-nas", word: "注定", sentence: assertion, level: "major" }]);
const good = `自己遲到是塞車，別人遲到是不靠譜。

我看過一段演講，講者說了一句很準的話：量自己，用的是心思；量別人，用的是結果。

我們看自己的事，前因後果都在眼前。看別人的事，只看得到最後那一幕。

下次對一個人很有意見的時候，可以多問自己一句：如果這件事是我做的，我會怎麼替自己解釋？

那個解釋，可能也是他的。`;
assert.deepEqual(erickHardIssues(hits(good)), []);

for (const word of ["卡住", "卡著", "卡關", "卡在", "卡點"]) {
  assert.deepEqual(hits(word).map(hit => hit.id), ["E1-stuck"]);
}
assert.equal(E1_CARD_WHITELIST.includes("信用卡"), true);
assert.equal(hits("用帶孩子的方式和一個成年人聊，每次都會卡一下、說不清楚。").find(hit => hit.id === "E1-stuck")?.word, "卡一");
assert.equal(hits("越卡越懷疑自己。").find(hit => hit.id === "E1-stuck")?.word, "越卡");
assert.equal(hits("最近工作很卡。").find(hit => hit.id === "E1-stuck")?.word, "很卡");
assert.equal(hits("心裡卡卡的。").find(hit => hit.id === "E1-stuck")?.word, "卡卡");
for (const sample of [
  "今天的 365 寶石卡已經送出。",
  "先去打卡，再把圖卡存起來。",
  "卡點五型自我檢查",
  "用信用卡付款。",
]) assert.deepEqual(hits(sample), []);
for (const word of ERICK_OPENERS) {
  const body = "我說：" + word + "只是引句。\r\n\r\n  「【（(" + word + "怎麼想？";
  assert.deepEqual(hits(body).map(hit => hit.word), [word]);
  assert.deepEqual(checkThreadsV2HardRules(body.replaceAll("\r", "")).bannedHookParagraphs, [2]);
}
assert.deepEqual(hits("我留意到。最近感覺很好。"), []);
for (const word of ["命定", "注定", "破解命運", "你一定會", "這個數字就是不好"]) {
  assert.equal(hits(word)[0].level, "major");
  for (const no of ["不是", "不會", "並非", "沒有", "不等於"]) assert.equal(hits(no + word)[0].level, "minor");
  assert.deepEqual(hits(word, "i8"), []);
}
assert.deepEqual(hits("你不是注定要離開，但你注定會回來。").map(hit => hit.level), ["minor", "major"]);
assert.deepEqual(hits("支撐一下。扛得動！"), [{ id: "E1-heavy", word: "扛", sentence: "扛得動！", level: "minor" }]);
assert.deepEqual(hits("卡點五型給你撐腰。"), []);
assert.deepEqual(hits("卡著了。\n\n撐一天。").map(hit => hit.id), ["E1-stuck", "E1-heavy"]);
assert.equal(checkNumerologyText(negated + "撐撐扛扛扛。").some(i => i.level === "block"), false);
assert.equal(checkNumerologyText(negated + "仍然要改命。").some(i => i.level === "block"), true);
assert.equal(checkNumerologyText(negated + assertion).some(i => i.level === "block"), true);

const fb = (text: string) => gateBlockers(runQualityGate(text, { platform: "facebook", brandId: "nas" })).map(i => i.code);
assert.deepEqual(fb(negated).filter(code => code.startsWith("erick_rule:")), []);
assert.ok(fb(assertion).includes("erick_rule:B-nas"));
assert.ok(fb(article).includes("erick_rule:E1-stuck"));

async function runReview() {
  for (const replacement of [good, assertion, negated]) {
    const review = await reviewWithRewrites({
      post: article, maxRewrites: 1, hardCheck: text => erickHardIssues(hits(text)),
      review: async () => ({ pass: true, failedRuleIds: [], fix: "" }),
      rewrite: async () => replacement,
    });
    const final = hits(review.post);
    const severity = classifyFinalReviewSeverity({ reviewPass: review.finalReviewPass, failedRuleIds: review.finalFailedRuleIds, hardIssues: review.finalHardIssues, comparisonCount: 0, hasMinorIssues: erickMinorTitles(final).length > 0 });
    assert.equal(severity, replacement === assertion ? "major" : replacement === negated ? "minor" : "pass");
    assert.deepEqual(erickRuleMetadata(hits(article), final), { erick_rules_version: ERICK_RULES_VERSION, erick_rule_hits: {
      first: [{ id: "E1-stuck", word: "卡住" }], final: replacement === good ? [] : [{ id: "B-nas", word: "注定" }],
    } });
  }
}
runReview().catch(error => { console.error(error); process.exitCode = 1; });

const files = [
  ...["writing-rules", "threads-method", "threads-content-review", "genres", "flow-structures", "entry-bridge"].map(name => "src/data/skills/" + name + ".ts"),
  ...readdirSync("src/data/brands").filter(name => name.endsWith(".ts")).map(name => "src/data/brands/" + name),
  "src/data/quizzes/index.ts",
];
for (const file of files) {
  assert.doesNotMatch(readFileSync(file, "utf8"), /卡住|卡著|卡關|卡在|卡點(?!五型)/u, file);
}
