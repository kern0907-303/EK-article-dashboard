import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildWritingRulesPrompt, getWritingRuleChecks, WRITING_RULES, WRITING_RULES_VERSION } from "../src/data/skills/writing-rules";
import { buildContentReviewPrompt, buildContentRewritePrompt, buildFacebookContentReviewPrompt, buildThreadsContentReviewPrompt, buildThreadsContentRewritePrompt, classifyFinalReviewSeverity, findUnsupportedFactStatements, minorReviewRuleTitles, parseContentReview, parseThreadsContentReview, reviewWithRewrites, validateA3Evidence, validateFactReviewEvidence } from "../src/data/skills/threads-content-review";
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
assert.ok(threadsPrompt.includes("立場直接寫成對讀者說的話，不用或許、可能連續軟化"));
assert.ok(!threadsPrompt.includes("表態句用「我認為／我會」直接講"));
assert.ok(facebookPrompt.includes("表態句用「我認為／我會」直接講"), "Facebook T3 維持原文");
assert.equal(threadsRules.filter((line) => /^【/u.test(line)).length, 7);
assert.equal(facebookRules.filter((line) => /^【/u.test(line)).length, 7);
assert.ok(!threadsPrompt.includes("book_notes:") && !threadsPrompt.includes("〔B"), "提示詞不帶書名來源代號");

const reviewPrompt = buildThreadsContentReviewPrompt({ brand: "abl", sceneSummary: "連考兩次都差一點", post: "一篇測試正文" });
for (const { id, title, check } of getWritingRuleChecks("threads")) {
  assert.ok(reviewPrompt.includes(`${id} ${title}：${check}`), `審稿提示詞要含 ${id} 的 check 欄位`);
}
for (const required of ["H1／H3", "H2", "H6", "A3", "V2／V3", "例子三問", "X1–X3", "T5"]) assert.ok(reviewPrompt.includes(required));
for (const question of THREADS_EXAMPLE_QUESTIONS) assert.ok(reviewPrompt.includes(question));
assert.ok(reviewPrompt.includes(threadsTargetReader("abl")));
assert.ok(reviewPrompt.includes("A3 回 skip") && reviewPrompt.includes("skippedRuleIds"), "沒有比較基準時 A3 必須 skip");
assert.ok(reviewPrompt.includes("合夥之前，先想清楚一件事。") && reviewPrompt.includes("必列 H2"), "空泛開場要判 H2");
assert.ok(reviewPrompt.includes("你想用新方式和他說話，卻不知道那是什麼") && reviewPrompt.includes("不可只因句子概括或用了「那」就判 H2"), "已指出關係與溝通困境的開場不應被 H2 誤判");
assert.ok(reviewPrompt.includes("五分鐘就能開始") && reviewPrompt.includes("時間和份量互相矛盾"), "V3 提示詞要含 ABL 動作矛盾反例");
assert.ok(reviewPrompt.includes("這篇可以跳過／先不用看") && reviewPrompt.includes("必列 H1 和 H3"), "明確勸目標讀者跳過時必須判 H1/H3 失敗");
assert.ok(reviewPrompt.includes("題目沒提供的年齡、數字、人物身分細節或因果"), "例子查核必須抓出題目未提供的具體事實");
assert.ok(reviewPrompt.includes("F1") && reviewPrompt.includes("歷史事件"), "Threads 審稿必查 F1 事實一致");
assert.ok(reviewPrompt.includes("不得使用" ) && reviewPrompt.includes("對比句型"), "審稿 fix 不得產生對比句");
assert.ok(reviewPrompt.includes("不得加入題目沒有的事實"), "審稿 fix 不得新增事實");
const openingReviewPrompt = buildContentReviewPrompt({ brand: "abl", platform: "threads", source: "固定題目場面", post: "固定正文", openingArm: "scene" });
assert.ok(openingReviewPrompt.includes("本篇有開頭寫法實驗"));
assert.ok(openingReviewPrompt.includes("firstLineMatchesStyle") && openingReviewPrompt.includes("secondParagraphConnects") && openingReviewPrompt.includes("readerIsProtagonist"));
assert.ok(!reviewPrompt.includes("firstLineMatchesStyle"), "沒有指定開頭寫法時不應加入三題審查");
const openingChecksPass = parseThreadsContentReview(JSON.stringify({ pass: true, failedRuleIds: [], fix: "通過。", openingChecks: { firstLineMatchesStyle: true, secondParagraphConnects: true, readerIsProtagonist: true } }));
assert.deepEqual(openingChecksPass.openingChecks, { firstLineMatchesStyle: true, secondParagraphConnects: true, readerIsProtagonist: true });
const openingChecksFail = parseThreadsContentReview(JSON.stringify({ pass: false, failedRuleIds: [], fix: "開頭需要重寫。", openingChecks: { firstLineMatchesStyle: false, secondParagraphConnects: true, readerIsProtagonist: true } }));
assert.equal(openingChecksFail.pass, false);
assert.equal(openingChecksFail.openingChecks?.firstLineMatchesStyle, false);
const failedWithoutReason = parseThreadsContentReview(JSON.stringify({ pass: false, failedRuleIds: [], fix: "沒有原因。", openingChecks: { firstLineMatchesStyle: true, secondParagraphConnects: true, readerIsProtagonist: true } }));
assert.ok(failedWithoutReason.review_error, "不通過且三題全過時必須留下審稿失敗原因");
const failedWithOpeningReason = parseThreadsContentReview(JSON.stringify({ pass: false, failedRuleIds: [], fix: "第一句不符合。", openingChecks: { firstLineMatchesStyle: false, secondParagraphConnects: true, readerIsProtagonist: true } }));
assert.equal(failedWithOpeningReason.review_error, undefined, "開頭三題有一題失敗時可不列規則代碼");
assert.equal(parseThreadsContentReview('{"pass":true,"failedRuleIds":[],"fix":"通過。"}').openingChecks, undefined, "審稿未回三題時不應假設通過");
assert.ok(reviewPrompt.includes("failedRuleIds 只能列規則庫 ID 的單一代碼"));
assert.ok(reviewPrompt.includes("F1 只查可驗證的外部事實陳述"));
assert.ok(reviewPrompt.includes("1897 年某公司") && reviewPrompt.includes("多數父母") && reviewPrompt.includes("研究顯示"));
assert.ok(reviewPrompt.includes("五分鐘做一個步驟") && reviewPrompt.includes("你手邊目前金額最高") && reviewPrompt.includes("明確寫成假設"));
assert.deepEqual(parseThreadsContentReview('{"pass":false,"failedRuleIds":["H1","H3"],"fix":"改寫第一句"}'), {
  pass: false, failedRuleIds: ["H1", "H3"], skippedRuleIds: [], factQuotes: [], factKinds: [], factEntities: [], fix: "改寫第一句",
});
const quoteAwareReview = parseThreadsContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"原句：『這不是假設，而是史實。』；類型：歷史事件；修改方向：刪除未提供的事件。"}');
assert.deepEqual(quoteAwareReview.factQuotes, ["這不是假設，而是史實。"], "F1 原句須在檢查修改方向前保留供定位");
assert.equal(quoteAwareReview.fix.includes("SAFE"), false);
assert.deepEqual(parseThreadsContentReview('{"pass":true,"failedRuleIds":[],"skippedRuleIds":["A3"],"fix":"沒有比較基準，跳過 A3。"}'), {
  pass: true, failedRuleIds: [], skippedRuleIds: ["A3"], factQuotes: [], factKinds: [], factEntities: [], fix: "沒有比較基準，跳過 A3。",
});
assert.deepEqual(parseThreadsContentReview('{"pass":false,"failedRuleIds":["A3"],"skippedRuleIds":["A3"],"fix":"沒有比較基準，跳過 A3。"}').failedRuleIds, [], "模型重複把 A3 列為 fail 與 skip 時，無基準的 skip 優先");
assert.deepEqual(parseContentReview('{"pass":true,"failedRuleIds":[],"skippedRuleIds":["A3"],"fix":"沒有比較基準，跳過 A3。"}', "facebook"), {
  pass: true, failedRuleIds: [], skippedRuleIds: ["A3"], factQuotes: [], factKinds: [], factEntities: [], fix: "沒有比較基準，跳過 A3。",
}, "Facebook 有 A3 規則時，也要能在缺少比較基準時合法 skip");
assert.equal(parseThreadsContentReview("not JSON").pass, false, "審稿格式錯誤時保守標記失敗");
assert.equal(parseContentReview('審稿結果如下：```json\n{"pass":true,"failedRuleIds":[],"fix":"通過。"}\n```').pass, true, "JSON 前後有說明文字時仍可安全解析");
assert.deepEqual(parseContentReview('{"pass":false,"failedRuleIds":["F1","COMP"],"fix":"刪掉新增事實原句"}', "facebook").failedRuleIds, ["F1", "COMP"]);
assert.deepEqual(parseContentReview('{"pass":false,"failedRuleIds":["H1／H3","X1–X3"],"fix":"逐項修正"}').failedRuleIds, ["H1", "H3", "X1", "X2", "X3"], "合併的必查 ID 需展開為單一規則代碼");
assert.ok(!parseContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"不是重寫方式不對，而是要補真實案例。"}').fix.includes("不是"), "違反限制的審稿 fix 必須替換成安全修改方向");
const malformedReview = parseThreadsContentReview("模型逾時，沒有 JSON");
assert.deepEqual(malformedReview.failedRuleIds, [], "審稿回覆解析失敗不能偽造所有規則失敗");
assert.ok(malformedReview.review_error, "審稿解析失敗要留下 review_error");
assert.deepEqual(findUnsupportedFactStatements("未來三十天的資金如何流動。多數人都只看月底餘額。", "應收款和預計入帳日、庫存、固定成本和付款日。"), ["未來三十天的資金如何流動。", "多數人都只看月底餘額。"]);
assert.deepEqual(findUnsupportedFactStatements("今天做一件事，把兩件事寫下來；利潤摸不到現金。", "今天就能做一件事。"), [], "流程數字和「不到」等一般用語不應當成統計");
assert.deepEqual(findUnsupportedFactStatements("五分鐘就能開始，不用另外排時間。", "今天找一份舊題，定好時間坐下來做完。"), [], "讀者動作裡的時間不得當成 F1");
assert.deepEqual(findUnsupportedFactStatements("你手邊目前金額最高的一筆應收款，預計哪一天會入帳？", "應收款與預計入帳日。"), [], "問讀者自己的問題不得當成 F1");
assert.deepEqual(findUnsupportedFactStatements("多數父母以為孩子不回應是因為不想聊。", "孩子離家上大學後，兩個月變得更獨立。"), ["多數父母以為孩子不回應是因為不想聊。"], "題目未提供的群體概括要列 F1");
assert.deepEqual(findUnsupportedFactStatements("店開始賺錢，對方改口說自己出資多，要拿走大部分。", "朋友合夥開店，賺錢後朋友要求拿走大部分利潤。"), [], "題目提供的大部分利潤不可因句子改寫而誤報");
assert.deepEqual(findUnsupportedFactStatements("這兩分鐘是在練習壓力下的提取。", "準備證照考試，練習考場壓力下找回記憶。"), [], "讀者練習動作裡的時間不可列 F1");
assert.deepEqual(findUnsupportedFactStatements("在下一筆大支出出去前，帳戶裡是否有確定到位的資金。", "應收款、庫存與固定成本。"), [], "以是否提問的讀者情境不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("把三欄的日期連起來，你會看見資金水位最低的那幾天。", "應收款、庫存與固定成本。"), [], "未指明天數的條件式讀者情境不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("填完，把最近三十天的付款日圈起來，往左看進帳的部分，有沒有缺口。", "應收款和預計入帳日、庫存和預計變現時間、固定成本和付款日。"), [], "讀者操作中的三十天範圍不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("兩人五五分帳。", "發文者與朋友合夥開店，盈虧各半。"), [], "題目所述兩方關係不得因數字改寫而誤報");
assert.deepEqual(findUnsupportedFactStatements("問題往往不在金額大小，而是在進出的時間點。", "應收款、庫存、固定成本和付款日。"), [], "一般論述中的『往往』不能單獨當作統計");
assert.deepEqual(findUnsupportedFactStatements("我認為親子關係進入新階段。", "孩子離家上大學後，兩個月變得更獨立。"), [], "作者的觀點不屬於外部事實");
assert.deepEqual(findUnsupportedFactStatements("一旦客戶晚幾天匯款，你的帳戶就會卡住。", "應收款與預計入帳日。"), [], "條件式讀者情境的時間不列 F1");
assert.deepEqual(findUnsupportedFactStatements("假設你今天手邊有一筆應收款，先寫下預計入帳日。", "應收款與預計入帳日。"), [], "明確標示假設的例子不得當成 F1");
assert.deepEqual(findUnsupportedFactStatements("如果你是 1990 年 3 月 15 日生，先把生日寫下來。", "生命數字示範。"), [], "故事稿讀者假設生日不得當成捏造年份");
assert.deepEqual(findUnsupportedFactStatements("假設生日是 1990 年 3 月 15 日，先把生日寫下來。", "生命數字示範。"), [], "故事稿假設生日格式不得當成捏造年份");
assert.deepEqual(findUnsupportedFactStatements("1897 年某公司搬到新工廠。", "題目沒有提供歷史資料。"), ["1897 年某公司搬到新工廠。"], "題目未提供的年份要列 F1");
assert.deepEqual(findUnsupportedFactStatements("二十坪的店面月租三十萬。", "二十多坪的店面月租三十萬。"), ["二十坪的店面月租三十萬。"], "來源的約略坪數不能被收窄成精確數字");
assert.deepEqual(findUnsupportedFactStatements("二十多坪的店面月租三十萬。", "二十多坪的店面月租三十萬。"), [], "保留來源的約略坪數語氣時通過 F1");
assert.deepEqual(findUnsupportedFactStatements("二十多坪的店面月租三十萬。", "二十坪的店面月租三十萬。"), [], "來源精確坪數可以概括為約略數字");
const f1WhitelistCases = [
  "今天花十分鐘就能做的盤點",
  "花三秒鐘看著鏡子裡的眼睛",
  "讓肩膀自然下沉三秒鐘。",
  "今晚睡前，你可以用三分鐘做一個最小的動作：",
  "以 1986 年 10 月 4 日為例，全部數字加起來是 29，2 加 9 是 11，1 加 1 是 2，主命數就是 2。",
  "你可以把西元生日的年月日八個數字逐位相加，得到的數字再逐位相加，直到剩下個位數。",
  "文中引用的觀點，出自方洙正所著《用心休息》。",
];
for (const sentence of f1WhitelistCases) {
  assert.deepEqual(findUnsupportedFactStatements(sentence, "核可書單包含方洙正《用心休息》。"), [], `F1 白名單放行：${sentence}`);
}
assert.deepEqual(findUnsupportedFactStatements("這個管理盲點普遍存在於不同經營場景。", "沒有相關統計。"), ["這個管理盲點普遍存在於不同經營場景。"], "普遍存在的群體概括維持擋下");
assert.deepEqual(findUnsupportedFactStatements("兩年後交給第二代員工帶，內容剩下七成。", "家族企業交接。"), ["兩年後交給第二代員工帶，內容剩下七成。"], "內容剩下七成必須維持 F1 擋下");
const ablSource = "有在上班，同時準備證照類考試，已考兩次未過，分別只差一分和四分，現在要準備第三次。";
const ablPost = "讀書時間夠，但考場裡什麼都找不到。\n\n已經考兩次、都只差幾分的人，問題通常不在熟練度。我認為卡住的地方是：你在書桌前記住的東西，到了考場會因為壓力提取不出來。\n\n今天可以試一個動作：選三題你本來就會的題目，站起來、換到另一個房間、限時作答。做完記下你卡住的那一題，那才是你真正需要多練的地方。\n\n你上次考場最卡的是哪一科？";
const unsupportedModelF1 = parseContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"只修正文句。"}');
assert.deepEqual(validateFactReviewEvidence(unsupportedModelF1, ablPost, ablSource).failedRuleIds, [], "沒有可定位原句或程式事實命中的 ABL 模型 F1 不得保留");
assert.equal(validateFactReviewEvidence(unsupportedModelF1, ablPost, ablSource).pass, true);
assert.deepEqual(findUnsupportedFactStatements("不用花超過五分鐘，也不用換教材。", "今天就找一個概念練習記憶提取。"), [], "讀者動作裡的五分鐘上限不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("考前一週，把寫錯的題目唸出來，蓋住答案。", "準備證照考試，練習在壓力下找回記憶。"), [], "讀者考前練習中的一週時間不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("五分鐘，不用開會。", "今天把合夥違約條款找出來。"), [], "讀者動作裡的五分鐘安排不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("問完停一秒，再開口，你說話的方式會不一樣。", "重新學習怎麼和成年的兒子說話。"), [], "讀者溝通動作裡的一秒不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("下次他傳訊息來，先問一個問題再說任何事。", "單親媽媽陪著兒子長大，母子倆十多年來什麼都聊。"), [], "問讀者一個問題是動作指引，不是新增統計");
assert.deepEqual(findUnsupportedFactStatements("兩個人說的不在同一層，彼此都覺得沒被聽見。", "單親媽媽陪著兒子長大，母子倆十多年來什麼都聊。"), [], "題目提供的母子關係足以支持兩個人的描述");
assert.deepEqual(findUnsupportedFactStatements("知道這些數字，跟看懂這些數字的流動，完全是兩件事。", "小企業月底檢查應收款、庫存和固定成本。"), [], "抽象論述的『兩件事』不是外部統計");
assert.deepEqual(findUnsupportedFactStatements("這是兩件不同的事。", "小企業月底檢查應收款、庫存和固定成本。"), [], "抽象論述的『兩件不同的事』不是外部統計");
assert.deepEqual(findUnsupportedFactStatements("倉儲裡的庫存，要等到變現那一天才能變成可用資金。", "小企業月底檢查應收款、庫存和固定成本。"), [], "泛指時間的『那一天』不是新增數字事實");
assert.deepEqual(findUnsupportedFactStatements("今天就能填好的四個動作", "小企業月底檢查應收款、庫存和固定成本。"), [], "文章自己的步驟數不是外部事實");
assert.deepEqual(findUnsupportedFactStatements("這兩件事之外，有五個人也提供了統計。", "小企業月底檢查應收款、庫存和固定成本。"), ["這兩件事之外，有五個人也提供了統計。"], "句子其他位置出現的真實數字仍須檢出");
assert.deepEqual(findUnsupportedFactStatements("今天花一點時間填一次，你對這個月的掌握度會有實質改變。", "應收款、庫存、固定成本與付款日。"), [], "讀者填寫動作的時間和次數不得列 F1");
assert.deepEqual(findUnsupportedFactStatements("很多關係就在這裡鬆開或卡死。", "母子重新學習怎麼說話。"), ["很多關係就在這裡鬆開或卡死。"], "對群體關係的概括判斷要列 F1");
assert.deepEqual(findUnsupportedFactStatements("許多管理者把報表整理得很工整。", "小企業檢查現金流。"), ["許多管理者把報表整理得很工整。"], "管理者群體概括要列 F1");
assert.deepEqual(findUnsupportedFactStatements("很多媽媽這時開始懷疑自己說錯什麼。", "單親媽媽陪兒子長大。"), ["很多媽媽這時開始懷疑自己說錯什麼。"], "媽媽群體概括要列 F1");
assert.deepEqual(findUnsupportedFactStatements("如果帳上有一筆款項，但這週要付出一大部分支出，應收款卻要在數週後才進來，中間就會產生時間差。", "應收款、庫存和固定成本三項資料。"), [], "假設性的讀者帳務情境及大部分支出不可誤報為 F1");
assert.deepEqual(findUnsupportedFactStatements("你需要把三筆關鍵資料放在同一個時間軸上。", "把資料放進三項：應收款、庫存和固定成本。"), [], "題目提供的三項資料和正文三筆資料量一致");
const quotedWorldF1 = parseContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"原句：『多數父母以為孩子不回應是因為不想聊。』；類型：群體概括；修改方向：刪除未提供的群體判斷。"}');
assert.deepEqual(validateFactReviewEvidence(quotedWorldF1, "多數父母以為孩子不回應是因為不想聊。", "母子今年九月同住。" ).failedRuleIds, ["F1"], "題目沒有的群體事實必須保留 F1");
const namedEntityF1 = parseContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"原句：『星河公司在台北成立。』；類型：公司名；名稱：『星河公司』；修改方向：刪除未提供的公司資料。"}');
assert.deepEqual(validateFactReviewEvidence(namedEntityF1, "星河公司在台北成立。", "小企業現金流整理。" ).failedRuleIds, ["F1"], "有引用原句、未提供公司名和類型的人名／機構名 F1 要保留");
const unsupportedA3 = parseThreadsContentReview('{"pass":false,"failedRuleIds":["A3"],"fix":"觀點沒有不同。"}');
assert.deepEqual(validateA3Evidence(unsupportedA3, "合夥簽下合約後發生分潤爭議。", "threads").failedRuleIds, [], "沒有比較基準時 A3 即使被模型列為失敗也要略過");
assert.deepEqual(validateA3Evidence(unsupportedA3, "留言區多數人認為簽合約傷感情。", "threads").failedRuleIds, ["A3"], "題目提供留言主流時 A3 仍要實際審查");
assert.deepEqual(findUnsupportedFactStatements("把每一筆列出，標註哪一天收進來。", "應收款和預計入帳日。"), [], "「哪一天」是未知日期欄位，不是新增數字");
assert.deepEqual(findUnsupportedFactStatements("九月離家上大學，兩個月後開始獨立。", "今年九月兒子離家上大學，兩個月後明顯獨立。"), [], "題目已提供的時間數字不應被誤判");
const genericOneSentence = "每次想放鬆，卻找不到一個真正可以放下來的地方。";
assert.deepEqual(findUnsupportedFactStatements(genericOneSentence, "失眠、考試和工作沒有停。", "threads"), [], "Threads 的『一個』泛稱不列 F1");
assert.deepEqual(findUnsupportedFactStatements("每天有三個人離職。", "工作現場。", "threads"), ["每天有三個人離職。"], "Threads 的真實數量仍列 F1");
assert.deepEqual(findUnsupportedFactStatements("研究顯示，一個人平均會後悔。", "心理練習。", "threads"), ["研究顯示，一個人平均會後悔。"], "Threads 的『一個』搭配世界主張仍列 F1");
assert.deepEqual(findUnsupportedFactStatements(genericOneSentence, "失眠、考試和工作沒有停。", "facebook"), [genericOneSentence], "Facebook 維持原本把『一個』當數字的判斷");
const genericOneF1 = parseContentReview('{"pass":false,"failedRuleIds":["F1"],"fix":"請修正數字。"}');
assert.deepEqual(validateFactReviewEvidence(genericOneF1, genericOneSentence, "失眠、考試和工作沒有停。", "threads").failedRuleIds, [], "Threads 的程式檢查與模型 F1 證據驗證要一致");
assert.deepEqual(validateFactReviewEvidence(genericOneF1, genericOneSentence, "失眠、考試和工作沒有停。", "facebook").failedRuleIds, ["F1"], "Facebook 的 F1 判斷不能改變");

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
assert.ok(facebookReviewPrompt.includes("F1 不抓的三種例子"));
assert.ok(facebookReviewPrompt.includes("今天列出四個步驟"), "文章自己的程序步驟數不得列 F1");
assert.ok(facebookReviewPrompt.includes("『往往』等一般論述語氣本身不是統計") && facebookReviewPrompt.includes("作者觀點／比喻"), "F1 要排除一般論述、觀點和比喻");
assert.ok(facebookReviewPrompt.includes("已由程式計數：3 次"));
const fbRewritePrompt = buildContentRewritePrompt({
  platform: "facebook", basePrompt: "原題目", post: "1897 年兩間工廠倒閉。", review: { pass: false, failedRuleIds: ["F1", "COMP"], fix: "原句：『1897 年兩間工廠倒閉。』刪除新增情節，改用讀者處境開場。" },
});
assert.ok(fbRewritePrompt.includes("F1：") && fbRewritePrompt.includes("COMP："));
assert.ok(fbRewritePrompt.includes("不新增對比句") && fbRewritePrompt.includes("不加入題目／摘要沒有的事實"));
assert.ok(fbRewritePrompt.includes("按正文順序只保留第一處對比句") && fbRewritePrompt.includes("直到計數不超過一次"));
const noCitationFbRewritePrompt = buildContentRewritePrompt({
  platform: "facebook", basePrompt: "【不引用】只使用應收款、庫存與固定成本。", post: "某一個星期，固定成本先支付，兩週後應收款才進來。",
  review: { pass: false, failedRuleIds: ["F1"], fix: "刪掉時間情境，改用讀者處境。" },
});
assert.ok(noCitationFbRewritePrompt.includes("【不引用 FB 重寫硬限制】") && noCitationFbRewritePrompt.includes("某一個星期……兩週後"));
assert.ok(noCitationFbRewritePrompt.includes("如果你的固定成本付款日早於應收款預計入帳日"));
const threadsRewritePrompt = buildContentRewritePrompt({ platform: "threads", basePrompt: "原題目", post: "有件事要想清楚。", review: { pass: false, failedRuleIds: ["V2"], fix: "加上具體動作。" } });
assert.ok(threadsRewritePrompt.includes("以明確動詞開始的具體動作"), "Threads V2 重寫要包含讀者可做的動作");
const noCitationFlow = buildFlowStructureDirective("J1", "i8", { noCitationStory: true });
assert.ok(noCitationFlow.includes("只能明確標示為「假設」情境"));
assert.ok(noCitationFlow.includes("題目未提供素材就省略故事步驟"));
assert.ok(noCitationFlow.includes("不要另加外部故事、案例或比喻") && noCitationFlow.includes("改用題目列出的資料或讀者自己的處境"), "不引用題目不可用外部案例或比喻填補故事步驟");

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

async function verifyV22HookAndActionRegressionsRewrite() {
  const cases = [
    {
      id: "H2",
      original: [
        "合夥之前，先想清楚一件事。",
        "朋友合夥開店，盈虧各半也簽了合約，賺錢後對方卻改口要求多拿。",
        "我認為要先把分潤和違約後果寫清楚。",
        "今天把你們靠默契在跑的一條規則寫下來，傳給對方確認。",
      ].join("\n\n"),
      fixed: [
        "簽了盈虧各半的合約，對方賺錢後卻要求多拿。",
        "朋友合夥開店，盈虧各半也簽了合約，賺錢後對方卻改口要求多拿。",
        "我認為要先把分潤和違約後果寫清楚。",
        "今天把你們靠默契在跑的一條規則寫下來，傳給對方確認。",
      ].join("\n\n"),
    },
    {
      id: "V3",
      original: [
        "兩次考試只差幾分，準備第三次很累。",
        "我認為還要練習在壓力下找回已經學會的內容。",
        "今天找一份舊題，定好時間坐下來做完，中途不查答案，做完再看錯在哪。五分鐘就能開始，不用另外排時間。",
        "你準備怎麼練習？",
      ].join("\n\n"),
      fixed: [
        "兩次考試只差幾分，準備第三次很累。",
        "我認為還要練習在壓力下找回已經學會的內容。",
        "今天找一份舊題，計時五分鐘做完，接著再檢查錯題。",
        "你準備怎麼練習？",
      ].join("\n\n"),
    },
  ];
  for (const regression of cases) {
    let reviewCalls = 0;
    let rewriteCalls = 0;
    const result = await reviewWithRewrites({
      post: regression.original,
      maxRewrites: 1,
      hardCheck: () => [],
      review: async () => {
        reviewCalls += 1;
        return reviewCalls === 1
          ? { pass: false, failedRuleIds: [regression.id], fix: regression.id === "H2" ? "第一句直接點出合夥分潤的具體情況。" : "動作的時間與份量要一致，明確把一份舊題限制在五分鐘內。" }
          : { pass: true, failedRuleIds: [], fix: "已通過必查項目。" };
      },
      rewrite: async ({ review }) => {
        rewriteCalls += 1;
        assert.deepEqual(review.failedRuleIds, [regression.id]);
        return regression.fixed;
      },
    });
    assert.equal(rewriteCalls, 1, `${regression.id} 失敗要觸發重寫`);
    assert.equal(reviewCalls, 2, `${regression.id} 重寫後要重新審稿`);
    assert.equal(result.finalReviewPass, true, `${regression.id} 修正後要通過`);
    assert.equal(result.post, regression.fixed);
  }
}

const autoGenerateSource = readFileSync("src/lib/auto-generate.ts", "utf8");
assert.ok(autoGenerateSource.includes('buildWritingRulesPrompt("facebook")'), "FB 主稿提示詞接入規則庫");
assert.ok(autoGenerateSource.includes("buildFacebookContentReviewPrompt"), "FB 主稿接上內容審稿");
assert.ok(autoGenerateSource.includes("noCitationStory: /【不引用】/u.test(prompt)"), "不引用例外加在 flow structure 生成指令");
assert.ok(autoGenerateSource.includes("【最高優先｜題目含不引用】") && autoGenerateSource.includes("不寫故事、案例或比喻"), "不引用限制必須放在 FB 完整提示詞末尾並優先於通用文體指令");
assert.ok(autoGenerateSource.includes("const reviewSource = prompt;"), "FB 的 F1 只能以題目 prompt 作為事實依據");
assert.ok(autoGenerateSource.includes("maxRewrites: 2"), "FB reviewWithRewrites 最多重寫兩次");
assert.ok(autoGenerateSource.includes("標題不可以用先否定再肯定的句型"), "標題對比句要被硬檢查點名");
assert.ok(autoGenerateSource.includes("實際計數：${comparisonCount} 次，上限 1。請只保留一句"), "對比句硬檢查要列出原句與上限");
assert.ok(autoGenerateSource.includes("finalSeverity === \"major\"") && autoGenerateSource.includes("finalSeverity === \"minor\""));
assert.ok(autoGenerateSource.includes("標題移除【】樣板符號") && autoGenerateSource.includes("正文不用⇨箭頭鏈"));
const tickSource = readFileSync("src/app/api/auto-pipeline/tick/route.ts", "utf8");
assert.ok(tickSource.indexOf("if (blockedReason)") < tickSource.indexOf("const callEnqueue ="), "FB 審稿未通過時，現有 manual 分支早於排程 enqueue");
assert.ok(tickSource.includes('status: "manual"') && tickSource.includes("blockedReason"));
assert.ok(tickSource.includes("可再改：") && tickSource.includes("generated.minorReviewTitles"), "FB minor fail 要給 Telegram 一行提醒且不設 blockedReason");
const threadsServer = readFileSync("src/lib/threads-direct-server.ts", "utf8");
assert.ok(threadsServer.includes("needs_manual_review: finalSeverity === \"major\""));
assert.ok(threadsServer.includes("row.minor_review_titles.join"), "Threads Telegram 稿件全文後列出 minor 規則標題");
assert.equal(classifyFinalReviewSeverity({ reviewPass: false, failedRuleIds: ["A3"], hardIssues: [], comparisonCount: 0 }), "minor");
assert.equal(classifyFinalReviewSeverity({ reviewPass: false, failedRuleIds: ["T5", "K3"], hardIssues: [], comparisonCount: 0 }), "minor");
assert.equal(classifyFinalReviewSeverity({ reviewPass: false, failedRuleIds: ["F1"], hardIssues: [], comparisonCount: 0 }), "major");
assert.equal(classifyFinalReviewSeverity({ reviewPass: false, failedRuleIds: [], hardIssues: [], comparisonCount: 2 }), "major");
assert.equal(classifyFinalReviewSeverity({ reviewPass: false, failedRuleIds: [], hardIssues: ["paragraph_over_80_chars"], comparisonCount: 0 }), "major");
assert.equal(classifyFinalReviewSeverity({ reviewPass: true, failedRuleIds: [], hardIssues: ["標題不可以用先否定再肯定的句型"], comparisonCount: 1 }), "major");
assert.equal(classifyFinalReviewSeverity({ reviewPass: true, failedRuleIds: [], hardIssues: [], comparisonCount: 1 }), "pass");
assert.deepEqual(minorReviewRuleTitles(["A3", "T5", "K3"]), ["觀點要跟主流不一樣", "用讀者的話，不用我們的話", "短段落，一段一個意思"]);
const migration = readFileSync("docs/sql/2026-12-09_threads_writing_rules_metadata.sql", "utf8");
for (const key of ["threads_hook_id", "writing_rules_version", "review_pass", "review_failed_rule_ids", "final_failed_rule_ids", "rewrite_count"]) {
  assert.ok(migration.includes(`'${key}'`), `migration 只擴充 experiment_json 的必要欄位 ${key}`);
}
const finalReviewMigration = readFileSync("docs/sql/2026-12-09_threads_final_review_metadata.sql", "utf8");
assert.ok(finalReviewMigration.includes("'final_review_pass', p_qa_json->'final_review_pass'"));
assert.ok(finalReviewMigration.includes("'threads_hook_id', v_hook_id"), "v2.2 migration 保留 threads_hook_id");
const severityMigration = readFileSync("docs/sql/2026-12-09_threads_final_severity.sql", "utf8");
assert.ok(severityMigration.includes("'final_severity', p_qa_json->'final_severity'"));
assert.ok(severityMigration.includes("'threads_hook_id', v_hook_id"), "v2.3 migration 保留 threads_hook_id");
void verifyMockReviewRewritesOnce()
  .then(verifyFinalReviewRunsAfterSecondRewrite)
  .then(verifyV22HookAndActionRegressionsRewrite)
  .then(() => console.log("writing rules and content review tests passed"))
  .catch((error) => { console.error(error); process.exitCode = 1; });
