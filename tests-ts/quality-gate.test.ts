import assert from "node:assert/strict";
import { applyMechanicalFixes, enforceCopyRules, checkConsistency, checkFormat, checkGarbled, gateBlockers, gateWarnings, hardToReadTitle, PLATFORM_LIMITS, runQualityGate } from "../src/lib/quality-gate";
import { prepareThreadsOutput } from "../src/lib/social-drift";
import { stripDisclaimers } from "../src/lib/plain-text";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);
const oldOpening = "很多人以為努力就會有結果，但真正卡住的往往不是不夠努力。";
assert.deepEqual(codes(gateBlockers(runQualityGate(oldOpening, { platform: "facebook" }))).sort(), ["erick_rule:E1-stuck", "erick_rule:E3-opener"]);
const good = "你連著幾天加班，同一份提案卻又被退了回來。我們這週聊三個常見的盲點，第一個是方向，第二個是節奏，第三個是你願不願意先停下來看一看。";

// 正常文章通過
assert.deepEqual(gateBlockers(runQualityGate(good, { platform: "facebook" })), []);

// 亂碼與編碼殘留
assert.ok(codes(checkGarbled("這是一段文字�壞掉了")).includes("replacement_char"));
assert.ok(codes(checkGarbled("æ ¸å¿ƒ ä¸­æ–‡ è¢«ç·¨ç¢¼ æäº†")).includes("mojibake"));
assert.ok(codes(checkGarbled("Donâ€™t stop")).includes("mojibake"));
assert.ok(codes(checkGarbled("正常\u0007文字")).includes("control_char"));
assert.ok(codes(checkGarbled("")).includes("empty"));

// AI 殘留與 JSON 殘留
assert.ok(codes(checkGarbled("以下是改寫後的版本：\n" + good)).includes("ai_chatter"));
assert.ok(codes(checkGarbled("很抱歉，我無法提供這個內容")).includes("ai_chatter"));
assert.ok(!codes(checkGarbled("抱歉，這週我沒有準時發文，因為我在處理一件很重要的事。")).includes("ai_chatter"));
assert.ok(!codes(checkGarbled("我無法忘記那一天，客戶哭著說她終於被看見了。" + good)).includes("ai_chatter"));
assert.ok(codes(checkGarbled('{"threads":"內容","instagram":"內容"}')).includes("json_leak"));

// 預留字樣
assert.ok(codes(checkGarbled(good + "【需補：案例】")).includes("placeholder"));
assert.ok(codes(checkGarbled(prepareThreadsOutput("【需補：案例】"))).includes("placeholder"), "Threads 的格式清理不可先刪掉需補標記繞過既有擋稿");
assert.ok(codes(checkGarbled(good + " undefined")).includes("placeholder"));

// 重複與截斷
assert.ok(codes(checkGarbled(good + "啊啊啊啊啊啊啊啊")).includes("repeat_run"));
assert.ok(codes(checkGarbled(good + "\n" + good)).includes("duplicate_line"));
assert.ok(codes(checkGarbled(good + good.replace(/。/g, "！") + "而且我們還可以，")).includes("truncated"));

// 簡體字：三個以上擋，一兩個提醒
assert.ok(gateBlockers(checkGarbled("这个时间我们来说一说，" + good)).some((i) => i.code === "simplified_chars"));
const one = checkGarbled("這是繁體文章，只有一個字「发」混進來。" + good);
assert.ok(one.some((i) => i.code === "simplified_chars" && i.level === "warn"));

// 格式
assert.ok(codes(checkFormat("這段話——有破折號", "facebook")).includes("dash"));
assert.ok(codes(checkFormat("## 標題\n內容", "threads")).includes("markdown"));
assert.ok(codes(checkFormat("**粗體**內容", "instagram")).includes("markdown"));
assert.equal(PLATFORM_LIMITS.threads, 500, "平台發佈上限維持 500，480 只限制 AI 改寫");
assert.deepEqual(checkFormat("字".repeat(500), "threads"), []);
assert.ok(codes(checkFormat("字".repeat(501), "threads")).includes("too_long"));
assert.ok(codes(checkFormat("字".repeat(61), "slide")).includes("too_long"));

// 一致性：新增數字會被擋，改寫後主題相近通過，完全不同的主題被擋
const master = "我有一位客戶，做了十五年的生意，每天忙到凌晨，卻總覺得自己沒有往前走。後來我們一起看了她的決策節奏，發現她把八成的時間花在別人的事情上。";
assert.ok(codes(checkConsistency(master, "客戶做了28年的生意，每天忙到凌晨。")).includes("new_numbers"));
assert.ok(codes(checkConsistency(master, "客戶做了二十八年的生意，每天忙到凌晨。")).includes("new_amounts"));
const paraphrase = "我有一位客戶，做生意做了十五年，每天忙到凌晨，卻覺得自己沒有前進。我們一起看她的決策節奏，才發現她把大部分時間花在別人的事情上。";
assert.deepEqual(gateBlockers(checkConsistency(master, paraphrase)), []);
const drift = "今天天氣很好，我們去海邊散步吧，看看浪花和夕陽，順便吃一份冰淇淋，再去市場挑選新鮮的水果和蔬菜，晚上回家煮一鍋熱湯。";
assert.ok(codes(checkConsistency(master, drift)).includes("topic_drift"));

// 免責聲明與品牌縮寫
assert.ok(codes(checkFormat("這是一個故事。故事情境為示意。", "facebook")).includes("disclaimer"));
assert.deepEqual(checkFormat("這是一個故事。\n以上故事純屬虛構，如有雷同，純屬巧合。", "facebook"), []);
assert.ok(codes(checkFormat("以上故事純屬虛構，如有雷同，純屬巧合。\n這句不該在後面。", "facebook")).includes("disclaimer"));
assert.ok(stripDisclaimers("這是一個故事。\n以上故事純屬虛構，如有雷同，純屬巧合。").endsWith("以上故事純屬虛構，如有雷同，純屬巧合。"));
assert.ok(codes(checkFormat("ABL 的方法很簡單。", "facebook")).includes("brand_abbrev"));
assert.ok(!codes(checkFormat("歡迎使用 #I8企業醫生 這個主題標籤。", "facebook")).includes("brand_abbrev"));

// 機械式自動修正
const fixed = applyMechanicalFixes("ABL 幫助很多人休息。\n這個故事很真實。故事情境為示意。\n，\nNAS 與 I8 一起合作 #I8企業醫生");
assert.ok(!/情境為示意/.test(fixed.text));
assert.ok(fixed.text.includes("艾伯林量子調頻 幫助很多人休息"));
assert.ok(fixed.text.includes("這個故事很真實。"));
assert.ok(fixed.text.includes("平衡空間 與 初八企業顧問"));
assert.ok(fixed.text.includes("#I8企業醫生"));
assert.ok(!fixed.text.split("\n").some((line) => line.trim() === "，"));
assert.ok(fixed.fixes.length >= 3);
assert.deepEqual(applyMechanicalFixes(good), { text: good, fixes: [] });

// 單一入口：實例全文一次處理
// 品牌名只當地點，不當主詞（當主詞 2026-11-26 起會擋稿，另有測試涵蓋）
const failing = enforceCopyRules("在 ABL 信息場調和的現場。\n一位女性，我們叫她 Joanna，每天很累。\n\n（故事情境為示意）", "facebook");
assert.ok(!/故事情境為示意|ABL/.test(failing.text));
// 故事與人名是允許的寫法，不會被擋
assert.equal(failing.blockers.length, 0);
assert.ok(failing.text.includes("Joanna"));
assert.equal(enforceCopyRules(good, "facebook").blockers.length, 0);

// 品牌當主詞 2026-11-26 起是擋稿項（說話的人規範）。
// 其餘次要問題仍然只提醒：重複段落、母稿沒有的數字、普通的【】
const levelOf = (issues: { code: string; level: string }[], code: string) => issues.find((issue) => issue.code === code)?.level;
assert.equal(levelOf(checkFormat("艾伯林量子調頻陪你走過每一天。" + good, "facebook"), "brand_voice"), "block");
assert.equal(levelOf(checkGarbled(good + "\n" + good), "duplicate_line"), "warn");
assert.equal(levelOf(checkConsistency(master, "客戶做了28年的生意，每天忙到凌晨。"), "new_numbers"), "warn");
assert.ok(!codes(checkGarbled(good + "【小提醒】")).includes("placeholder"));
assert.ok(codes(checkGarbled(good + "【需補：案例】")).includes("placeholder"));
// 2026-11-26 起品牌當主詞是擋稿項，同一句話在這裡也要被擋
assert.ok(enforceCopyRules("艾伯林量子調頻陪你走過每一天。" + good, "facebook").blockers.some((i) => i.code === "brand_voice"));
// 品牌名當地點或服務名稱仍然放行
assert.equal(enforceCopyRules("我在艾伯林量子調頻帶過一個案子。" + good, "facebook").blockers.length, 0);
assert.equal(enforceCopyRules("艾伯林量子調頻的做法是先看狀態。" + good, "facebook").blockers.length, 0);

// 2026-10-30 回歸案例：ABL 排到「【長照的兩種放手，承認有限不等於放棄】」，
// 整個標題被【】包住。那是批次提示詞樣板的格式被模型抄進標題，不是標題的一部分，
// 而且圖卡印的就是第一行，等於連圖上都會有那對括號。
const bracketTitle = "【長照的兩種放手，承認有限不等於放棄】\n\n那天她在病房外站了很久。" + good;
const bracketFixed = applyMechanicalFixes(bracketTitle);
assert.equal(bracketFixed.text.split("\n")[0], "長照的兩種放手，承認有限不等於放棄", "整段包住的標題要拆掉外層括號");
assert.ok(bracketFixed.fixes.some((fix) => fix.includes("【】")), "要記下做了這個修正");
assert.equal(hardToReadTitle(bracketFixed.text), "", "拆完就不該再提醒");

// 【需補：…】與【保留區塊1】是有意義的標記，不可以被拆掉
const needMore = applyMechanicalFixes("【需補：科學依據】\n\n" + good);
assert.equal(needMore.text.split("\n")[0], "【需補：科學依據】", "需補標記要原樣保留");
const keepBlock = applyMechanicalFixes("沉默不等於大度\n\n【保留區塊1】\n\n" + good);
assert.ok(keepBlock.text.includes("【保留區塊1】"), "保留區塊要原樣保留");
assert.equal(keepBlock.text.split("\n")[0], "沉默不等於大度", "乾淨的標題不要被動到");

// 只有單邊或夾在中間的【】拆不掉，要提醒，交給重寫迴圈換標題
assert.ok(hardToReadTitle("【限時】三個方法\n\n" + good).includes("【】"));
assert.ok(hardToReadTitle("【需補：科學依據】\n\n" + good).includes("【】"));
// 乾淨標題不可以誤報
assert.equal(hardToReadTitle("沉默不等於大度\n\n" + good), "");
// 只提醒不擋稿，否則已排程的舊稿會整批發不出去
const bracketIssues = runQualityGate("【限時】三個方法\n\n" + good, { platform: "facebook" });
assert.equal(gateBlockers(bracketIssues).length, 0);
assert.ok(gateWarnings(bracketIssues).some((issue) => issue.code === "title_readability"));

console.log("quality-gate tests passed");
