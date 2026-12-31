import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  THREADS_EXAMPLE_QUESTIONS, THREADS_HOOK_IDS, THREADS_METHOD_VERSION, THREADS_REPLY_STEPS, THREADS_SELECTION_QUESTIONS,
  THREADS_STRUCTURE_IDS, buildThreadsJsonRepairPrompt, buildThreadsLengthRewritePrompt, buildThreadsSceneSummary, buildThreadsSelectionPrompt, buildThreadsWritingPrompt, checkThreadsWarnings, countComparisonPhrases, findComparisonPhraseSentences,
  checkThreadsParagraphs, checkThreadsV2HardRules, sanitizeTopicSummary, threadsLengthRewriteReason, threadsOpeningReviewIssues, threadsStyleRewriteReasons, threadsStructureSkeleton,
} from "../src/data/skills/threads-method";
import { buildSeedFacebookPrompt } from "../src/data/skills/threads-fb-seeds";
import { FLOW_STRUCTURES } from "../src/data/skills/flow-structures";
import { normalizeThreadsReviewAction } from "../src/lib/threads-review-actions";

assert.equal(THREADS_METHOD_VERSION, "threads-direct-v2.5");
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
  assert.ok(prompt.includes("寫作規則（依接話五步分組"));
  assert.ok(prompt.includes("H1 "));
  assert.ok(prompt.includes("X1 "));
  assert.ok(prompt.includes("像坐在讀者旁邊說話"));
  assert.ok(prompt.includes("一句白話體悟"));
  assert.ok(!prompt.includes("第一人稱判斷"));
  assert.ok(!prompt.includes("概括熱門場面"));
  assert.ok(!/book_notes:/u.test(prompt));
}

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
assert.ok(selection.includes("摘要中已有的行業、職業或身分詞必須保留"));
assert.ok(buildThreadsWritingPrompt({ brand: "i8", sceneSummary: "美髮業／設計師／原文未說明行業", structureType: "J1", hookId: "freeinfo" }).includes("若標記原文未說明行業，不可自行補猜"));
assert.equal(sanitizeTopicSummary("她說「我一定會考過」並 @someone https://example.com"), "她說（原句略）並");
assert.ok(buildThreadsSceneSummary("兩位店家聊成本，設計師抽成五成").includes("設計師"), "摘要保留設計師身分");
assert.ok(buildThreadsSceneSummary("兩位店家聊成本，設計師抽成五成").includes("原文未說明行業"), "來源沒有行業時明確標記，不猜行業");
assert.ok(buildThreadsSceneSummary("美髮業店家說設計師抽成五成").includes("美髮業"), "摘要保留已提供的行業");
assert.ok(buildThreadsSceneSummary("原文提到「設計師抽成」，店家仍在對帳").includes("設計師"), "引用文字清洗後仍保留身份線索");

const warnings = checkThreadsWarnings("很多人不是沒努力，是沒停下來。\n我認為先看清代價更重要。\n不是方向錯，是順序亂了。");
assert.equal(warnings.notButIsCount, 2);
assert.equal(warnings.startsManyPeople, true);
assert.equal(warnings.stancePresent, true);
assert.deepEqual(warnings.hits, ["comparison_phrase_over_once", "many_people_opening", "commentator_voice"]);
assert.equal(checkThreadsWarnings("我建議你先列出月租與抽成。").stancePresent, true, "以讀者為主角的『我建議你』也是明確立場");
assert.equal(checkThreadsWarnings("有個女生後來換了工作").startsInventedPerson, true);
assert.ok(checkThreadsWarnings("我認為這是關鍵。").hits.includes("commentator_voice"));
assert.ok(checkThreadsWarnings("有個手機維修現場的畫面。").hits.includes("secondhand_scene"));
assert.ok(checkThreadsWarnings("曾經有一間店把責任寫清楚。").hits.includes("secondhand_scene"));
assert.ok(checkThreadsWarnings("有一次店裡又忙起來。").hits.includes("secondhand_scene"));
assert.ok(!checkThreadsWarnings("有一次你把手機扣在桌上。").hits.includes("secondhand_scene"), "有一次你是讀者自己的經驗，不算轉述");
assert.ok(!checkThreadsWarnings("腦中的畫面慢慢變清楚。").hits.includes("secondhand_scene"), "腦中的畫面不是有個／有一個畫面轉述");
assert.ok(checkThreadsWarnings("有一個手機維修場景正在發生。").hits.includes("secondhand_scene"));
assert.ok(!checkThreadsWarnings("這是腦中的畫面，不是外部場景。").hits.includes("secondhand_scene"));
assert.deepEqual(threadsOpeningReviewIssues(undefined), []);
assert.equal(threadsOpeningReviewIssues({ firstLineMatchesStyle: false, secondParagraphConnects: false, readerIsProtagonist: false }).length, 3);
const nasDec8 = [
  "你說了幾次話，發現他回應的方式換了一個人。",
  "很多人談到孩子離家，說的是捨不得。但我覺得更難的，是他還在，卻用一套你不熟悉的方式和你說話。",
  "不是他疏遠你，是他在用成人的位置站回來。而你還拿著媽媽的接球方式，接了一個不一樣的球。",
  "今天可以試一件事：他說完一句話，先不給建議，說「你是怎麼想的？」就停在那裡，聽他講完。這一步比調整語氣快，也更讓他覺得被當成人看。",
  "關係沒有壞，只是換了一個階段，你們都在重新找位置。",
].join("\n\n");
assert.equal(checkThreadsWarnings(nasDec8).comparisonPhraseCount, 3, "12/8 NAS 試稿的六類對比句型合計要算出三次");
assert.equal(checkThreadsV2HardRules("第一句明確講出讀者問題。\n\n補充題目中的資料。\n\n今天花五分鐘，把房租和抽成填進表格。").benefitActionFound, true, "填寫成本表是有效的讀者動作");
assert.equal(checkThreadsWarnings(nasDec8).startsManyPeople, true, "段落開頭禁用詞要檢查全文");
assert.deepEqual(checkThreadsV2HardRules(nasDec8).bannedHookParagraphs, [2]);
assert.equal(checkThreadsParagraphs("第一段。\n\n第二段。\n\n第三段。").valid, true);
assert.ok(checkThreadsParagraphs("單一段落沒有空行分隔。").hits.includes("missing_paragraphs"));
assert.ok(checkThreadsParagraphs(["甲".repeat(81), "第二段", "第三段"].join("\n\n")).hits.includes("paragraph_over_80_chars"));
assert.equal(threadsStyleRewriteReasons("不是甲是乙。\n\n不是丙是丁。\n\n第三段。").length, 1);
assert.equal(threadsStyleRewriteReasons("第一段。\n\n第二段。\n\n第三段。").length, 0);
assert.ok(threadsStyleRewriteReasons("我認為這件事要先停下來。\n\n第二段。\n\n第三段。").some((reason) => reason.includes("評論員口吻")));
assert.ok(threadsStyleRewriteReasons("有個手機維修現場的畫面。\n\n第二段。\n\n第三段。").some((reason) => reason.includes("正在發生的事")));
assert.ok(checkThreadsV2HardRules("沒分段的長文，第一句很短。".padEnd(160, "字")).hits.includes("missing_paragraphs"));
const longHook = ["這個開場句超過了規定的二十五個字而且還在繼續說明細節。", "我看過很多這樣的情況。", "寫下今天要做的第一個小步驟。"].join("\n\n");
assert.ok(checkThreadsV2HardRules(longHook).hits.includes("hook_over_25_chars"));
const twoNotIs = ["工作分潤先談清楚。", "不是出資少就沒貢獻，是分工沒有對齊。", "不是合約寫錯，是權責還沒談完。", "列出雙方各自負責的項目。"].join("\n\n");
assert.equal(checkThreadsV2HardRules(twoNotIs).comparisonPhraseCount, 2);
assert.ok(checkThreadsV2HardRules(twoNotIs).hits.includes("comparison_phrase_over_once"));
const allComparisonForms = "沒有說錯，只是漏了重點。不一定是準備不足。說的是忙，但更難的是沒人接手。與其硬撐，不如先分工。不只省時間，更減少重工。";
assert.equal(checkThreadsWarnings(allComparisonForms).comparisonPhraseCount, 5);
assert.equal(countComparisonPhrases("我沒有選今天。\n只是先把資料整理好。"), 1, "否定與肯定轉折可以出現在相鄰兩句");
const comparisonSentences = findComparisonPhraseSentences("不是努力不夠，而是規則沒有對齊。表面上沒事，底層其實已經改變。我以為會很順，其實第一步就偏了。");
assert.equal(comparisonSentences.length, countComparisonPhrases("不是努力不夠，而是規則沒有對齊。表面上沒事，底層其實已經改變。我以為會很順，其實第一步就偏了。"), "對比句清單與計數必須共用同一套規則");
assert.ok(comparisonSentences.some((sentence) => sentence.includes("不是努力不夠")));
assert.ok(comparisonSentences.some((sentence) => sentence.includes("表面上沒事")));
assert.ok(comparisonSentences.some((sentence) => sentence.includes("我以為會很順")));
assert.equal(findComparisonPhraseSentences("不是能力不夠，是判斷標準不清楚").length, 1, "標題對比句也要被同一個 helper 點名");
const v21Regression = JSON.parse(readFileSync("tests-fixtures/writing-review-regressions-v2_1.json", "utf8")) as Record<string, string>;
assert.equal(countComparisonPhrases(v21Regression.nas_threads_v2_1_final), 3, "NAS v2.1 最終稿必須算出三次");
assert.equal(countComparisonPhrases(v21Regression.nas_threads_2026_12_08), 3, "12/8 NAS 試稿必須算出三次");
assert.ok(countComparisonPhrases(v21Regression.facebook_i8_1897_v2_1) >= 5, "FB 1897 稿必須算出至少五次");
assert.equal(countComparisonPhrases(v21Regression.i8_threads_v2_1), 1, "I8 v2.1 最終稿必須算出一次");
const v22Calibration = JSON.parse(readFileSync("tests-fixtures/writing-review-calibration-v2_2.json", "utf8")) as Record<string, string>;
assert.equal(countComparisonPhrases(v22Calibration.threads_abl_v2_2_final), 1, "ABL v2.2 最終稿必須算出一次");
assert.equal(countComparisonPhrases(v22Calibration.threads_nas_v2_2_final), 2, "NAS v2.2 最終稿必須算出兩次");
assert.ok(countComparisonPhrases(v22Calibration.facebook_i8_v2_2_final) >= 2, "FB v2.2 最終稿至少算出兩次");
assert.equal(countComparisonPhrases("我以為會很順。其實第一步就卡住。"), 1, "以為與其實相鄰兩句時算一次");
assert.equal(countComparisonPhrases("表面上很順。底層其實有問題。"), 1, "表面上與底層其實相鄰兩句時算一次");
assert.equal(countComparisonPhrases("看起來沒事。\n其實問題還在。"), 1, "看起來與其實跨換行時算一次");
assert.equal(countComparisonPhrases("重點不在速度，而在順序。"), 1, "不在……而在要算對比句");
assert.equal(countComparisonPhrases("沒說出口，只是先放著。"), 1, "沒……只是要算對比句");
assert.ok(checkThreadsV2HardRules("想把關係說清楚的人，這篇可以跳過。\n\n補充場景。\n\n列出一件事。", undefined, "challenge").hits.includes("challenge_reader_exclusion"), "challenge 不得排除目標讀者");
assert.ok(!checkThreadsV2HardRules("有一次你想把話說清楚。\n\n補充場景。\n\n列出一件事。", undefined, "challenge").hits.includes("challenge_reader_exclusion"), "有一次你是讀者自身經驗，不應誤擋");
const bannedMiddle = ["第一段有場景。", "最近忙到很晚。", "有個男生說他很累。"].join("\n\n");
assert.deepEqual(checkThreadsV2HardRules(bannedMiddle).bannedHookParagraphs, [2, 3]);
const noBenefitAction = ["分潤爭議很少只關於錢。", "我認為雙方要先說清楚各自期待。", "真正難談的，是彼此怎麼看公平。", "你會怎麼選？"].join("\n\n");
assert.ok(checkThreadsV2HardRules(noBenefitAction).hits.includes("benefit_action_missing"));
// 任務單提供的 I8 段落片段，保留分段以檢查最後兩段的動作。
assert.equal(checkThreadsV2HardRules("你會怎麼整理？\n\n把上個月進來的錢分成四格……\n\n每格先填。").benefitActionFound, true);
for (const unit of ["格", "欄", "份", "類", "堆"]) {
  assert.equal(checkThreadsV2HardRules(`把資料分成 4 ${unit}。`).benefitActionFound, true);
}
assert.equal(checkThreadsV2HardRules("股東之間的分成一直談不攏。").benefitActionFound, false);

const explicitBenefitAction = ["你把他送出門，回頭發現家裡安靜。", "我覺得關係變了，溝通也得跟著調整。", "下次他傳訊息，換成問一件他最近在意的事，問完等他回。", "你最近一次和孩子好好說話是什麼時候？"].join("\n\n");
assert.equal(checkThreadsV2HardRules(explicitBenefitAction).benefitActionFound, true);
assert.equal(checkThreadsV2HardRules("今晚選五題你確定會的，不翻書，把解題過程大聲說出來。").benefitActionFound, true);
assert.equal(checkThreadsWarnings("我不同意這種分潤方式。").stancePresent, true);
assert.ok(!checkThreadsWarnings("沒有第一人稱判斷也可以。").hits.includes("missing_first_person_stance"));
assert.deepEqual(threadsOpeningReviewIssues(), [], "審稿沒有回三題時不應排除開頭實驗");
assert.equal(threadsOpeningReviewIssues({ firstLineMatchesStyle: false, secondParagraphConnects: false, readerIsProtagonist: false }).length, 3);
const approvedAbl = [
  "訊息已讀，你把手機扣在桌上，十秒後又翻過來看。",
  "明明已經決定不回了，手指還是自己滑開對話框。你在等的，是他會不會先傳那句「在幹嘛」。每天聊到半夜的那幾週，身體記得那個時間點，到了就開始等。",
  "最累的，是一邊等，一邊還要裝作不在乎。",
  "今晚把手機放到另一個房間，十分鐘就好。讓身體先離開等待的姿勢，心不用急著跟上。",
  "你現在是在放下，還是在等他先開口？",
].join("\n\n");
const approvedI8 = [
  "你交代的事，他第三次做錯了。",
  "你吸一口氣，想著要不要再講一次，還是乾脆自己來。想像一間手機維修店：同一個人，拆機慢、出錯多，換去櫃台接客人，客人指名找他。",
  "人沒換，位置換了。",
  "今天拿張紙，把你的人一個個寫下來，旁邊寫他最近哪一次讓你省心。那件事在哪裡，他的位置就在哪裡。",
  "你現在最想放棄的那個人，最近哪一次讓你省心過？",
].join("\n\n");
for (const approved of [approvedAbl, approvedI8]) {
  assert.deepEqual(checkThreadsWarnings(approved).hits, [], "認可稿不應有 Threads warning");
  assert.deepEqual(checkThreadsV2HardRules(approved).hits, [], "認可稿不應有 Threads hard hit");
}

const seedPrompt = buildSeedFacebookPrompt({ brand: "i8", structureType: "J1", threadText: "你交代的事，他第三次做錯了。", sourcePostId: "post-1", readerReplies: 3 });
assert.ok(seedPrompt.includes("場面加表態：第二段才概括熱門場面的意思"), "FB 擴寫提示恢復 0e4e0f1 的場面規則");
assert.ok(!seedPrompt.includes("現場：把讀者放進正在發生的場面"), "Threads v2.5 的短文五步不可套到 FB");
assert.ok(!seedPrompt.includes("第一人稱判斷"));
assert.ok(seedPrompt.includes("概括熱門場面的意思"), "FB 擴寫仍可拆解熱門場面的意思");
const directServer = readFileSync("src/lib/threads-direct-server.ts", "utf8");
assert.ok(!directServer.includes("全文找不到『我』的判斷句"));
assert.equal(normalizeThreadsReviewAction("通過"), "approve");
assert.equal(normalizeThreadsReviewAction("擋下"), "block");
assert.equal(normalizeThreadsReviewAction("修改後通過"), "edit_and_approve");
assert.equal(normalizeThreadsReviewAction("unexpected"), "unexpected");
