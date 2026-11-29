// 社群改寫走樣：把長文改寫成 Threads 與 IG 版本時，不得加入原文沒有的行動呼籲與禁用字，不得刪掉關鍵段落。
// 2026-11-27 艾伯林牙齒那篇的兩個改寫就是這樣走樣的，這裡用當天的原文與系統改寫實際比對。
import assert from "node:assert/strict";
import { checkSocialDrift, driftFeedback, fitKeepingKeys, hasExactThreadsPassage, keyParagraphs, prepareThreadsOutput, prepareThreadsSource, retention, shouldAcceptThreadsRetry, stripThreadsPlaceholderMarkers, stripTrailingHashtags, threadsKeepPrompt, threadsRequiredMinimumLength, threadsRequiredPassages, threadsRequiredPassagesFailure, ThreadsAdaptationLimitError, THREADS_MAX_CHARS, THREADS_PLATFORM_MAX_CHARS, type DriftIssue } from "../src/lib/social-drift";
import { stripDashes, stripMarkdown } from "../src/lib/plain-text";

assert.equal(threadsRequiredMinimumLength(["甲乙丙", "丙丁戊"]), 5, "相鄰必留句重疊時只計一次重疊文字，不以可選段落空白誤擋");
assert.equal(threadsRequiredMinimumLength(["完整開場句", "開場"]), 5, "已包含在其他必留句中的文字不重複計算");
assert.equal(threadsRequiredMinimumLength(["a b", "bc"]), 3, "必留句長度下界忽略可變空白及非必要段落間距");
const manyRequiredPassages = Array.from({ length: 20 }, (_, index) => `保留句條目${String(index).padStart(2, "0")}結尾`);
assert.equal(threadsRequiredMinimumLength(manyRequiredPassages), manyRequiredPassages.reduce((sum, passage) => sum + passage.length, 0), "多句必留內容使用非階乘下界，避免預檢卡住");
const droppedIssue: DriftIssue[] = [{ kind: "dropped", message: "必留句缺失" }];
const wordIssue: DriftIssue[] = [{ kind: "word", message: "新增禁用詞" }];
assert.ok(shouldAcceptThreadsRetry("長版", "短版", droppedIssue, [], "repair"), "修復後通過所有檢查時採用");
assert.ok(!shouldAcceptThreadsRetry("長版", "短版", droppedIssue, wordIssue, "repair"), "修復時即使總問題減少，也不可增加禁用詞問題");
assert.ok(shouldAcceptThreadsRetry("超過上限的長內容", "更短的內容", [{ kind: "length", message: "超長" }], [{ kind: "length", message: "仍超長" }], "compress"), "壓縮重試可逐輪變短且不增加完整性問題");
assert.ok(!shouldAcceptThreadsRetry("原版", "短版", [], wordIssue, "compress"), "壓縮重試不可新增禁用詞問題");
assert.equal(THREADS_PLATFORM_MAX_CHARS, 500, "人工發佈上限維持平台 500 字限制");
assert.equal(prepareThreadsSource("## 開場**原句**\n\n收尾句。"), prepareThreadsSource("開場原句\n\n收尾句。"), "流水線與看板改寫用相同清理規則抽必留句");
assert.equal(prepareThreadsOutput("【需補：資料】\n\n【保留區塊1】"), "【需補：資料】\n\n【保留區塊1】", "輸出須保留工作標記交由既有品管阻擋");
assert.equal(stripThreadsPlaceholderMarkers("正文【保留區塊1】\n【待確認：資料】\n【需補：素材】"), "正文\n【待確認：資料】\n【需補：素材】", "排程前移除圖表佔位符，但保留所有品管會擋下的標記");
assert.equal(stripThreadsPlaceholderMarkers("請看下圖：\n\n【保留區塊1】"), "", "移除圖卡佔位符時一併移除懸空的看圖引導句");
assert.equal(prepareThreadsSource("【需補：資料】\n\n【保留區塊1】"), "", "工作標記不當成母稿必留文章句");
assert.equal(stripThreadsPlaceholderMarkers("數據如下圖：【保留區塊1】"), "", "看圖佔位符所在的整句都要移除，不可留下句子碎片");
assert.equal(stripThreadsPlaceholderMarkers("正文【需補：素材】"), "正文【需補：素材】", "品質閘門認得的需補標記要留下來讓閘門擋下");
assert.equal(stripThreadsPlaceholderMarkers(`正文【${"甲".repeat(31)}需補：素材】`), "正文", "超出品質閘門 30 字範圍的文字不可被當成有效需補標記保留");
assert.equal(stripThreadsPlaceholderMarkers("第一句。第二句。\n第三句。"), "第一句。第二句。\n第三句。", "沒有看圖佔位符時不重排原有句子與換行");
assert.equal(stripThreadsPlaceholderMarkers("正文\n\n【保留區塊1】\n\n\n下一段"), "正文\n\n下一段", "清除非視覺佔位符後將多餘空行收斂為一個空行");
assert.equal(stripThreadsPlaceholderMarkers("請看下圖：\n\n中間說明。\n\n【保留區塊1】"), "中間說明。", "佔位符不相鄰時也清除純看圖指引");
assert.equal(stripThreadsPlaceholderMarkers("數據如下圖：\n\n【保留區塊1】"), "", "佔位符前含普通引導文字時整句也要移除");
assert.equal(stripThreadsPlaceholderMarkers("如下圖【需補：圖表來源】顯示睡眠下降。"), "如下圖【需補：圖表來源】顯示睡眠下降。", "有實質內容的句子保留原句與需補標記，交由原品質閘門擋下");
assert.equal(stripThreadsPlaceholderMarkers("請看下圖：【需補：圖表來源】"), "請看下圖：【需補：圖表來源】", "純看圖句中的需補標記仍保留給品管擋下");
assert.equal(stripThreadsPlaceholderMarkers("如下圖所示。\n\n【保留區塊1】"), "", "移除佔位符時一併清除只剩所示的懸空看圖句");
assert.equal(stripThreadsPlaceholderMarkers("請看下圖，你也可以重新開始。\n\n【保留區塊1】"), "請看下圖，你也可以重新開始。", "含實質收尾內容的視覺提示不得整句刪除");
const hashtagSource = prepareThreadsSource("開場原句。\n\n這幾天留意一下。\n\n真正的收尾句。\n#情緒覺察 #平衡空間");
assert.ok(!hashtagSource.includes("#"), "來源母稿結尾的 hashtag 行不是 Threads 必留內文");
assert.equal(threadsRequiredPassages(hashtagSource).at(-1), "真正的收尾句。", "結尾標籤行不能取代真正的收尾句");
const taggedMaster = "開場原句。\n\n這幾天留意一下。\n\n真正的收尾句。\n#情緒覺察 #平衡空間";
const taggedOutput = "開場原句。\n\n這幾天留意一下。\n\n真正的收尾句。\n#情緒覺察 #平衡空間";
assert.deepEqual(checkSocialDrift(prepareThreadsSource(taggedMaster), taggedOutput, "threads", { policySource: taggedMaster }).filter((issue) => issue.kind === "cta"), [], "已存在的 hashtags 以原始母稿為基準，不可誤判成新增");
const cleanedTaggedMaster = prepareThreadsSource(stripDashes(stripMarkdown(stripTrailingHashtags(taggedMaster))));
assert.equal(threadsRequiredPassages(cleanedTaggedMaster).at(-1), "真正的收尾句。", "流水線先清掉尾端標籤再做 Markdown 清理時仍須抽到真正收尾");
const multiLineTaggedMaster = "真正的收尾句。\n\n生命數字\n#a\n#b";
assert.equal(threadsRequiredPassages(prepareThreadsSource(multiLineTaggedMaster)).at(-1), "真正的收尾句。", "多行尾端 hashtag 與標籤列標題不可變成必留收尾句");
const markedThreadsSource = prepareThreadsSource("開場前【需補：素材】後。\n\n這幾天留意身體的訊號。\n\n收尾原句。");
const markedThreadsOutput = "開場前【需補：素材】後。\n\n這幾天留意身體的訊號。\n\n收尾原句。";
assert.deepEqual(checkSocialDrift(markedThreadsSource, markedThreadsOutput, "threads").filter((issue) => issue.kind === "dropped"), [], "工作標記不應讓必留句誤報走樣");
const limitError = new ThreadsAdaptationLimitError("必留內容超限");
assert.equal(limitError.status, 422);
assert.equal(limitError.code, "THREADS_ADAPTATION_LIMIT");
const passageFailure = threadsRequiredPassagesFailure([{ kind: "dropped", message: "Threads 必留原句未完整保留：收尾句" }]);
assert.equal(passageFailure?.code, "THREADS_REQUIRED_PASSAGES_MISSING");
assert.equal(passageFailure?.status, 422);
assert.match(passageFailure?.message || "", /原文未更新/u);
assert.equal(threadsRequiredPassagesFailure([{ kind: "word", message: "禁用詞提醒" }]), null, "既有其他警告不混成必留句錯誤");

const ORIGINAL = `牙齒痛了很久，我才發現它早就說過了

前陣子，我的牙齒開始痛。

一開始是隱隱的。
小到你根本不會把它當一回事的那種。

我照常吃飯，照常工作。
它偶爾提醒我一下，我偶爾想一下，然後就忘了。

後來它提醒得越來越大聲。
直到有一天，我發現我沒辦法好好吃東西了。

我去看了牙醫。
醫生看完，給我的建議是拔掉。
除此之外，沒有別的。

我當場愣住。
這從來不在我的選項裡。

回家的路上我一直在想。
這顆牙不是今天才出問題的。
它很早就說了，只是說得很小聲。

➤ ❝ 很多時候不是沒有提醒，是我們沒把它當一回事。 ❞

就像車子儀表板上亮了一個小燈。
車還能開，所以我們繼續開。
等到車停在路邊，才想起那個燈亮了多久。

那天之後，我做的第一件事，是跟它說對不起。
對不起，讓你承擔了這麼久，我現在才聽見。

然後我把坊間針對敏感牙齒的護理用品一口氣買齊。
每次吃完東西就刷牙，再用沖牙機清一次。
很認真，像在補一門欠了很久的課。

一個禮拜過去了。
變化很小，小到要很仔細才感覺得到。

我這才明白，它是慢慢變成這樣的，所以也急不來。

我們這樣對待身體，其實已經很久了。

這幾天留意一下。
你身上有沒有哪個地方，一直小小聲地在提醒你，而你還沒理它。

等我真的聽懂這顆牙的時候，它已經等我很久了。`;

// 2026-11-27 系統的 Threads 改寫（已排程那一版）
const THREADS_DRIFTED = `你身上有沒有一個地方，一直小小聲地在提醒你，但你還沒理它？

前陣子我牙齒開始痛。
一開始是隱隱的，小到不會當一回事的那種。

我照常吃飯，照常工作。
它偶爾提醒我，我偶爾想一下，然後就忘了。

後來它提醒得越來越大聲。
直到我發現自己沒辦法好好吃東西了，才終於去看醫生。

醫生說，拔掉。

回家路上我一直在想，這顆牙不是今天才出問題的。
它很早就說了，只是說得很小聲，而我一直沒把它當一回事。

就像儀表板上亮了一個小燈。
車還能開，所以繼續開。
等到車停在路邊，才想起那個燈亮了多久。

我對它說了對不起。
對不起，讓你撐了這麼久，我現在才聽見。

其實我們對自己的身體、情緒、內在狀態，常常也是這樣。
不是沒有訊號，是我們習慣先忽略。
等到撐不住了，才發現它等我們很久了。

很多時候，卡住不是突然發生的。
它是一點一點累積的，是長期沒有被好好照顧的狀態，慢慢堆到你扛不動為止。

你現在身上，有沒有哪個訊號，你其實早就感覺到了，只是還沒停下來好好聽它說話？

不需要等到撐不住才開始。
你可以先從看見自己的狀態開始。
艾伯林量子調頻`;

// 2026-11-27 系統的 IG 改寫（被品管擋下、沒有排程那一版）的後段
const IG_DRIFTED = `${ORIGINAL.split("\n\n").slice(1, 12).join("\n\n")}

💛 我們這樣對待身體，其實已經很久了。

明明很累，卻停不下來。

你不需要再一個人硬撐。

如果你最近也感覺自己哪裡一直亮著小燈，卻不確定從哪裡開始，歡迎私訊我們，或點擊首頁連結 Link in Bio 了解 艾伯林量子調頻 個人狀態分析。

艾伯林量子調頻 #艾伯林量子調頻 #個人狀態調和 #信息場支持 #情緒訊號 #身心狀態`;

// 1. 關鍵段落：關鍵句、這幾天留意、最後一段
{
  const keys = keyParagraphs(ORIGINAL);
  assert.ok(keys.some((p) => p.includes("很多時候不是沒有提醒")));
  assert.ok(keys.some((p) => p.includes("這幾天留意一下")));
  assert.ok(keys.some((p) => p.includes("等我真的聽懂這顆牙的時候")));
}

// 2. 昨天的 Threads 改寫：加了卡住、撐、扛，刪掉了關鍵句與收尾
{
  const issues = checkSocialDrift(ORIGINAL, THREADS_DRIFTED, "threads");
  const text = issues.map((i) => i.message).join("\n");
  assert.ok(issues.some((i) => i.kind === "word") && /卡住/.test(text) && /撐/.test(text) && /扛/.test(text), text);
  assert.ok(issues.some((i) => i.kind === "dropped"), "關鍵句與收尾被改掉要抓到");
}

// 3. 昨天的 IG 改寫：加了私訊、Link in Bio、主題標籤、硬撐
{
  const issues = checkSocialDrift(ORIGINAL, IG_DRIFTED, "instagram");
  const text = issues.map((i) => i.message).join("\n");
  assert.ok(/私訊/.test(text) && /Link in Bio/.test(text), text);
  assert.ok(/主題標籤/.test(text), text);
  assert.ok(/「撐」/.test(text) && /「調和」/.test(text), text);
  assert.ok(issues.some((i) => i.kind === "dropped"), "IG 刪了原文後半段要抓到");
}

// 4. 原文照用不算走樣
assert.deepEqual(checkSocialDrift(ORIGINAL, ORIGINAL, "instagram"), []);
assert.ok(checkSocialDrift(ORIGINAL, ORIGINAL, "threads").some((issue) => issue.kind === "length"), "原文超過 480 字仍需獨立提出長度提醒");

// 5. 中段濃縮不再按保留比例判走樣；如果超過字數上限會另列長度提醒
{
  const condensed = `牙齒痛了很久，我才發現它早就說過了

前陣子我的牙齒開始痛，一開始是隱隱的，我照常吃飯、照常工作，偶爾想一下就忘了。

直到有一天沒辦法好好吃東西，去看牙醫，醫生的建議是拔掉。我當場愣住。

回家路上我一直在想，它很早就說了，只是說得很小聲。

➤ ❝ 很多時候不是沒有提醒，是我們沒把它當一回事。 ❞

那天我跟它說對不起，讓你承擔了這麼久，我現在才聽見。
護理用品買齊，認真刷了一個禮拜，變化很小。它是慢慢變成這樣的，所以也急不來。

這幾天留意一下。
你身上有沒有哪個地方，一直小小聲地在提醒你，而你還沒理它。

等我真的聽懂這顆牙的時候，它已經等我很久了。`;
  const condensedIssues = checkSocialDrift(ORIGINAL, condensed, "threads");
  assert.ok(!condensedIssues.some((issue) => issue.kind === "dropped"), JSON.stringify(condensedIssues));
  assert.ok(condensed.length <= THREADS_MAX_CHARS, "可發佈版本必須符合 480 字上限");
}

// 6. 原文本來就有行動呼籲時，改寫保留同類不算走樣；原文沒有就一個都不能加
{
  const withCta = `${ORIGINAL}\n\n詳細連結我放在留言區第一則。`;
  assert.ok(!checkSocialDrift(withCta, `${ORIGINAL}\n\n在下面留言「連結」兩個字，我私訊給你。`, "instagram").some((i) => i.kind === "cta"));
  assert.ok(checkSocialDrift(ORIGINAL, `${ORIGINAL}\n\n想了解可以預約。`, "instagram").some((i) => i.kind === "cta"));
  // 原文已有連結指路，改寫另外加「預約」仍算走樣
  assert.ok(checkSocialDrift(withCta, `${withCta}\n\n想了解可以預約。`, "instagram").some((i) => i.kind === "cta"));
}

// 8. 2026-11-28 實例：流水線在 FB 母稿最後加了「連結在留言區第一則」與主題標籤，那一行不算收尾段落
{
  const master = `${ORIGINAL}\n\n詳細資訊與連結放在留言區第一則。\n生命數字 #自我探索 #關係說明書`;
  const keys = keyParagraphs(master);
  assert.ok(!keys.some((p) => p.includes("留言區第一則")), "連結指路不是關鍵段落");
  assert.ok(keys.some((p) => p.includes("等我真的聽懂這顆牙的時候")), "收尾改看前一段");
  assert.ok(!checkSocialDrift(master, ORIGINAL, "threads").some((i) => i.kind === "dropped"), "Threads 不帶連結指路不算刪段落");
}

// 9. 「這幾天留意」行動句改字或拿掉都不行
{
  const reworded = ORIGINAL.replace("這幾天留意一下。\n你身上有沒有哪個地方，一直小小聲地在提醒你，而你還沒理它。", "這幾天試試看，留意身上哪裡一直在小聲提醒你。");
  assert.ok(checkSocialDrift(ORIGINAL, reworded, "threads").some((i) => i.kind === "dropped"), "行動句改字必須被抓到");
  const removed = ORIGINAL.replace("這幾天留意一下。\n你身上有沒有哪個地方，一直小小聲地在提醒你，而你還沒理它。", "");
  assert.ok(checkSocialDrift(ORIGINAL, removed, "threads").some((i) => i.kind === "dropped"));
}

// Threads 中段可改寫；開場、行動句、收尾要逐字保留，引用出處與 FB 收尾不列入清單
{
  const required = threadsRequiredPassages(ORIGINAL);
  assert.equal(required.length, 3);
  assert.equal(required[0], "牙齒痛了很久，我才發現它早就說過了");
  assert.equal(required[1], "這幾天留意一下。");
  assert.equal(required[2], "等我真的聽懂這顆牙的時候，它已經等我很久了。");
  const fullyRewrittenMiddle = [required[0], "中段完全改成精簡的新寫法。", required[1], required[2]].join("\n\n");
  assert.deepEqual(checkSocialDrift(ORIGINAL, fullyRewrittenMiddle, "threads"), []);

  for (const passage of required) {
    const withoutPassage = required.filter((item) => item !== passage).join("\n\n");
    assert.ok(checkSocialDrift(ORIGINAL, withoutPassage, "threads").some((issue) => issue.kind === "dropped"));
  }

  const tooLong = required[0] + "\n\n" + required[1] + "\n\n" + "中".repeat(THREADS_MAX_CHARS + 1) + "\n\n" + required[2];
  const lengthIssues = checkSocialDrift(ORIGINAL, tooLong, "threads");
  assert.ok(lengthIssues.some((issue) => issue.kind === "length"));
  assert.ok(!lengthIssues.some((issue) => issue.kind === "dropped"), "中段內容不再計算保留比例");
  assert.ok(driftFeedback(lengthIssues, "threads", required).includes(required[2]), "重試提示需保留完整收尾句");

  const source = "文中引用的觀點，出自《示例書》。\n\n開場原句在這裡。\n\n中間內容。\n\n這幾天留意身邊的變化。\n\n結尾原句。 #主題標籤\n\n詳細資訊與連結放在留言區第一則。";
  assert.deepEqual(threadsRequiredPassages(source), ["開場原句在這裡。", "這幾天留意身邊的變化。", "結尾原句。"]);
  const citationInOpeningParagraph = "文中引用的觀點，出自《示例書》。開場原句在這裡。\n\n這幾天留意生活細節。\n\n結尾原句。";
  assert.deepEqual(threadsRequiredPassages(citationInOpeningParagraph), ["開場原句在這裡。", "這幾天留意生活細節。", "結尾原句。"]);
  const pointerBetweenOpeningSentences = "開場第一句。詳細資訊與連結放在留言區第一則。開場第二句。\n\n這幾天留意生活細節。\n\n結尾原句。";
  assert.deepEqual(threadsRequiredPassages(pointerBetweenOpeningSentences), ["開場第一句。", "開場第二句。", "這幾天留意生活細節。", "結尾原句。"], "排除開場中的指路句時逐句保留，不能拼出母稿不存在的相連句子");

  const prefixedPointer = "文中引用的觀點，出自《示例書》。\n\n開場原句在這裡。\n\n中間內容。\n\n這幾天留意身邊的變化。\n\n結尾原句。\n\n想看完整版，連結在留言區第一則。\n#主題標籤";
  assert.deepEqual(threadsRequiredPassages(prefixedPointer), ["開場原句在這裡。", "這幾天留意身邊的變化。", "結尾原句。"], "帶引導文字的純連結指路與標籤不能取代收尾句");
  assert.deepEqual(threadsRequiredPassages("開場原句。\n\n這幾天留意生活細節。\n\n請看下圖："), ["開場原句。", "這幾天留意生活細節。"], "來源末尾單獨的看圖指引不是必留收尾");
  assert.deepEqual(threadsRequiredPassages("開場原句。\n\n這幾天留意生活細節。\n\n請看下圖，你也可以重新開始。"), ["開場原句。", "這幾天留意生活細節。", "請看下圖，你也可以重新開始。"], "帶有實質收尾內容的句子不因出現看圖字樣而被排除");
  const urlFooter = "開場原句。\n\n中間內容。\n\n這幾天留意生活細節。\n\n收尾原句。\n\n延伸閱讀：https://example.com/article?source=fb";
  assert.deepEqual(threadsRequiredPassages(urlFooter), ["開場原句。", "這幾天留意生活細節。", "收尾原句。"], "網址內的句點與問號不可把網址切成假收尾");

  const sameParagraph = "開場原句。\n\n中段內容。\n\n這幾天留意生活細節。\n\n收尾金句。詳細資訊與連結放在留言區第一則。\n#主題標籤";
  assert.deepEqual(threadsRequiredPassages(sameParagraph), ["開場原句。", "這幾天留意生活細節。", "收尾金句。"], "CTA 與收尾同段時只排除 CTA 句，不得整段排除");
  const mixedActionPointer = "開場原句。\n\n中段內容。\n\n詳細資訊放在留言區第一則，這幾天留意你的呼吸。\n\n收尾句。";
  assert.deepEqual(threadsRequiredPassages(mixedActionPointer), ["開場原句。", "詳細資訊放在留言區第一則，這幾天留意你的呼吸。", "收尾句。"], "連結指路與行動句同句時仍要保留行動句原句");
  assert.deepEqual(threadsRequiredPassages("開場原句。\n\n這幾天留意生活細節。\n\n短收尾 #主題"), ["開場原句。", "這幾天留意生活細節。", "短收尾"], "短收尾與標籤同列時仍要保留收尾句");
  const multiSentenceOpening = "開場第一句。開場第二句。\n\n這幾天留意生活細節。\n\n收尾原句。";
  assert.deepEqual(threadsRequiredPassages(multiSentenceOpening), ["開場第一句。開場第二句。", "這幾天留意生活細節。", "收尾原句。"]);
  assert.deepEqual(checkSocialDrift(multiSentenceOpening, multiSentenceOpening, "threads"), [], "來源本身的多句開場必須逐字通過，不可插入額外空格");
  const multilineOpening = "第一行開場沒有標點\n第二句開場。\n第三句開場。\n\n這幾天留意生活細節。\n\n謝謝你看到這裡";
  assert.deepEqual(threadsRequiredPassages(multilineOpening), ["第一行開場沒有標點\n第二句開場。\n第三句開場。", "這幾天留意生活細節。", "謝謝你看到這裡"], "多行開場與無標點短收尾都要保留");
  assert.deepEqual(checkSocialDrift(multilineOpening, multilineOpening, "threads"), [], "母稿含多行開場時照抄應通過");
  assert.equal(hasExactThreadsPassage("收尾原句。\n下一行。", "收尾原句。"), true, "只容許換行差異，句子仍逐字比較");
  assert.equal(hasExactThreadsPassage("第一句。第二句。", "第一句。\n第二句。"), true, "中文逐字保留不受換行是否存在影響");
  assert.equal(hasExactThreadsPassage("收尾原句改字。", "收尾原句。"), false);
  const keepPrompt = threadsKeepPrompt(["開場原句。", "行動原句。", "收尾原句。"]);
  assert.ok(keepPrompt.includes("收尾原句。") && keepPrompt.includes("不能截掉結尾"));
  const feedback = driftFeedback(droppedIssue, "threads", ["開場原句。", "收尾原句。"]);
  assert.ok(feedback.includes("【必留原句】") && feedback.includes("【本輪檢查問題】") && !feedback.includes("3. "), "必留句和檢查問題分區標示，不混用連續編號");
  assert.ok(keepPrompt.includes("threads 請回傳空字串"), "流水線格式需使用 threads 欄位名稱");
  assert.ok(threadsKeepPrompt(["必留句。"], "social_copy").includes("social_copy 請回傳空字串"), "看板改寫格式需使用 social_copy 欄位名稱");
  assert.ok(!keepPrompt.includes("回報無法完成"), "提示不得要求模型回報 JSON 格式沒有的失敗欄位");
}

// 句尾引號要隨完整句子保留，避免只留下「」」而讓檢查失效。
{
  const quoted = "開場原句。\n\n這幾天留意：「先停一下。」\n\n收尾是「慢一點也沒關係。」";
  assert.deepEqual(threadsRequiredPassages(quoted), ["開場原句。", "這幾天留意：「先停一下。」", "收尾是「慢一點也沒關係。」"]);
  assert.deepEqual(checkSocialDrift(quoted, quoted, "threads"), [], "引號結尾原句照放要通過");
  const withoutClosing = quoted.replace("收尾是「慢一點也沒關係。」", "收尾改寫了。別的句子有引號「」");
  assert.ok(checkSocialDrift(quoted, withoutClosing, "threads").some((issue) => issue.kind === "dropped"), "不能用孤立引號假裝收尾已保留");
}

// 7. 給模型的修改要求有寫出問題
assert.ok(driftFeedback(checkSocialDrift(ORIGINAL, THREADS_DRIFTED, "threads")).includes("修改要求"));
assert.ok(retention("很多時候不是沒有提醒", "很多時候不是沒有提醒，是我們") === 1);

// 單換行版面沒有段落分隔時，不能把第一個句子擅自當成開場；超過上限就應 fail closed。
{
  const noBlankLines = `開場句完整保留。\n${"中段內容。".repeat(100)}\n這幾天留意生活裡的小變化。\n收尾金句完整保留。`;
  const required = threadsRequiredPassages(noBlankLines);
  assert.equal(required[0], noBlankLines, "只有單換行時，整個首段仍按原段落規則列為必留");
  assert.ok(required[0].length > THREADS_MAX_CHARS);
  assert.ok(threadsKeepPrompt(required).includes("回傳空字串"), "必留首段本身超限時提示必須停止排程");
  const notTruncated = fitKeepingKeys(noBlankLines, THREADS_MAX_CHARS, required);
  assert.ok(notTruncated.length > THREADS_MAX_CHARS, "必留首段本身超限時保留完整原句，不以尾端截斷假裝通過");
  assert.ok(notTruncated.endsWith("收尾金句完整保留。"), "必留收尾不能被壓縮函式切掉");
  assert.ok(checkSocialDrift(noBlankLines, "開場句完整保留。\n這幾天留意生活裡的小變化。\n收尾金句完整保留。", "threads").some((issue) => issue.kind === "dropped"));
}

// 模型依允許的斷行把必留開場拆成兩段時，壓縮也必須保留兩段原句片段。
{
  const splitOpening = fitKeepingKeys("開場句必須保留\n\n原句不能拆改\n\n可刪除的中段\n\n收尾原句", 8, ["開場句必須保留原句不能拆改", "收尾原句"]);
  assert.ok(splitOpening.includes("開場句必須保留") && splitOpening.includes("原句不能拆改"), splitOpening);
  assert.ok(splitOpening.endsWith("收尾原句"), "分段壓縮後收尾仍須完整");
  const prefixedSplitAction = fitKeepingKeys(`開場原句\n\n行動前綴：這幾天留意生活裡\n\n的變化並且照原句保留\n\n${"中間可以刪除。".repeat(100)}\n\n收尾原句`, 30, ["開場原句", "這幾天留意生活裡的變化並且照原句保留", "收尾原句"]);
  assert.ok(prefixedSplitAction.includes("行動前綴：這幾天留意生活裡") && prefixedSplitAction.includes("的變化並且照原句保留"), "必留句從段落中途開始並跨段時，即使需要超限 fail closed 也不能刪掉前半或後半");
  assert.ok(prefixedSplitAction.endsWith("收尾原句") && prefixedSplitAction.length > 30, "必留句加上開場收尾仍超限時回傳完整內容，不能刪必留段落");
  const shortFragment = fitKeepingKeys("開場原句\n\n留意\n\n這段中間內容可以刪除\n\n這幾天留意生活細節\n\n收尾原句", 24, ["開場原句", "這幾天留意生活細節", "收尾原句"]);
  assert.ok(!shortFragment.split("\n\n").includes("留意"), "只碰巧是必留句片段的短中段仍可移除");
  const adjacentFragment = fitKeepingKeys("開場原句\n\n留意\n\n這幾天留意生活細節\n\n收尾原句", 20, ["開場原句", "這幾天留意生活細節", "收尾原句"]);
  assert.ok(!adjacentFragment.split("\n\n").includes("留意"), "緊鄰必留句之前的短片語不可因合併後命中而被誤標為必留");
}

console.log("social drift tests passed");
