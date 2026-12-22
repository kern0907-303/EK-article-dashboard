import assert from "node:assert/strict";
import { isStoryModeEnabled, isStoryPreviewOfflineAllowed, isWeeklyResearchBatch, mergeStoryExperiment, selectStoryEntries, STORY_TECHNIQUES, buildStoryBlueprintAuditPrompt, buildStoryBlueprintPrompt, buildStoryCraftPrompt, filterStoryFictionFacts, missingStoryBlueprintSteps, normalizeStoryBlueprintAudit, replaceStoryParagraph, storyAbstractWordIssues, storyBodyParagraphs, storyHardIssues } from "../src/data/skills/story-craft";
import { nextStoryScheduleSlot } from "../src/lib/story-schedule";
import { readFileSync } from "node:fs";

assert.equal(isWeeklyResearchBatch("research", "2026-12-21T00:03:00.000Z"), true, "台北週一的 research 是週批次");
assert.equal(isWeeklyResearchBatch("research", "2026-12-21T23:03:00.000Z"), false, "台北週二的 research 不是週批次");
assert.equal(isWeeklyResearchBatch("research", "2026-12-20T23:30:00.000Z"), true, "UTC 週日但台北週一要算週批次");
assert.equal(isWeeklyResearchBatch("manual", "2026-12-21T00:03:00.000Z"), false);
assert.equal(isStoryModeEnabled({}), false, "故事功能旗標預設關閉");
assert.equal(isStoryModeEnabled({ STORY_MODE_ENABLED: "true" }), true);
assert.equal(isStoryPreviewOfflineAllowed({ NODE_ENV: "test", STORY_PREVIEW_OFFLINE: "1" }), true);
assert.equal(isStoryPreviewOfflineAllowed({ NODE_ENV: "production", STORY_PREVIEW_OFFLINE: "1" }), false, "production 不可使用保底稿");

const fake = [
  { brandId: "nas", prompt: "一位女性和男友家人吃飯，回家後反覆想著那句話。", scheduledAt: "2026-12-26T04:10:00.000Z" },
  { brandId: "i8", prompt: "老闆補不完現場的缺，員工走後空班又回到自己身上。", scheduledAt: "2026-12-27T04:10:00.000Z" },
  { brandId: "abl", prompt: "明明累壞了，躺下卻更清醒，明天要回的信一件件排出來。", scheduledAt: "2026-12-28T04:10:00.000Z" },
  { brandId: "nas", prompt: "一個抽象的市場觀察，沒有人物與現場。", scheduledAt: null },
];
const selected = selectStoryEntries(fake);
assert.equal(selected.length, 3, "最多挑三篇");
assert.deepEqual(selected.map((item) => item.entry.brandId), ["nas", "i8", "abl"], "先分散品牌");
assert.ok(selected.every((item) => STORY_TECHNIQUES.includes(item.technique as never)));

const existing = { experiment_id: "exp-1", arm: "B", nested: { keep: true } };
const merged = mergeStoryExperiment(existing, { selected: true, reason: "有現場", technique: STORY_TECHNIQUES[0], original_scheduled_at: null, confirm_status: "pending", feedback: "" });
assert.equal(merged.experiment_id, "exp-1", "原本實驗資料保留");
assert.deepEqual(merged.nested, { keep: true });
assert.equal((merged.story as { selected: boolean }).selected, true);

const prompt = buildStoryCraftPrompt({ brand: "NAS", technique: STORY_TECHNIQUES[0], material: "一位女性在飯桌上聽見一句話", claim: "看見交換資格的模式" });
assert.ok(prompt.includes("每週故事稿模式") && prompt.includes(STORY_TECHNIQUES[0]));
assert.ok(prompt.includes("1000 到 1500 字") && prompt.includes("結尾重新出現"));
assert.ok(prompt.includes("不是……是……") && prompt.includes("第一段必須含「想像」或直接用「你」"));
assert.ok(buildStoryBlueprintPrompt({ brand: "NAS", technique: STORY_TECHNIQUES[0], material: "一位女性在飯桌上聽見一句話" }).includes("STORY_BLUEPRINT_JSON_V1"));
const objectTechnique = STORY_TECHNIQUES.find((item) => item.startsWith("物件三次互動"));
assert.ok(objectTechnique, "skill 新增物件三次互動招式");
assert.ok(buildStoryBlueprintPrompt({ brand: "NAS", technique: objectTechnique!, material: "一個日常物件反覆出現" }).includes("物件三次互動"));
const blueprint = { technique: objectTechnique!, steps: [
  { name: "物件登場", paragraphs: [1] },
  { name: "第二次出現意思改變", paragraphs: [2] },
  { name: "第三次出現帶出原因", paragraphs: [3] },
  { name: "錯過或選擇", paragraphs: [4] },
  { name: "結尾回扣", paragraphs: [5] },
], callback_detail: "同一個物件在結尾重新出現" };
assert.ok(buildStoryBlueprintAuditPrompt("標題\n\n你把物件放下。", blueprint).includes("STORY_BLUEPRINT_AUDIT_JSON_V1"));
const fiveParagraphDraft = ["標題", "正文第一段", "正文第二段", "正文第三段", "正文第四段", "正文第五段"].join("\n\n");
const replacedThirdParagraph = replaceStoryParagraph(fiveParagraphDraft, 3, "正文第三段已替換");
assert.equal(storyBodyParagraphs(replacedThirdParagraph)[2], "正文第三段已替換", "藍圖第 3 段要替換標題後的正文第 3 段");
assert.ok(buildStoryBlueprintAuditPrompt(fiveParagraphDraft, blueprint).includes("標題（不計入正文段落編號）") && buildStoryBlueprintAuditPrompt(fiveParagraphDraft, blueprint).includes("第 3 段：正文第三段"), "藍圖審查要使用不計標題的正文段落編號");
assert.deepEqual(missingStoryBlueprintSteps(blueprint, normalizeStoryBlueprintAudit({ steps: [{ name: "物件登場", paragraph: 1, sentence: "你把物件放下。", found: true }] })), ["第二次出現意思改變", "第三次出現帶出原因", "錯過或選擇", "結尾回扣"]);
assert.equal(prompt.includes("sources.md"), false);
assert.equal(prompt.includes("http"), false);
assert.equal(prompt.includes("很多人"), false, "故事提示不可叫模型使用群體泛稱");
assert.equal(prompt.includes("卡"), false, "故事提示不可使用禁字");
assert.equal(filterStoryFictionFacts(["想像你走進辦公室。", "1897 年某公司成立。"], true).length, 1);
assert.equal(filterStoryFictionFacts(["如果你是 1990 年 3 月 15 日生，先把生日寫下來。", "1998 年日本便當店開門。"], true).length, 1, "假設生日可作示範，不當成捏造事件");
assert.equal(storyAbstractWordIssues("標題\n\n你整理組織協作。\n\n你又做角色權責。\n\n最後回到桌前。").length, 1, "抽象詞超過一次列 minor");
assert.ok(storyHardIssues("標題\n\n你把杯子放在桌上。\n\n你又拿起那個杯子。\n\n最後把杯子放回桌上。", true).some((issue) => issue.includes("不足 1000 字")));
assert.ok(storyHardIssues("標題\n\n你把杯子放在桌上。\n\n你又拿起那個杯子。\n\n最後把杯子放回桌上。\n" + "字".repeat(1000), true).length === 0, "合格長度、細節與回扣不應被故事硬檢查擋下");
assert.ok(storyHardIssues("標題\n\n燈亮了，桌上的紙沒有動。\n\n你把紙收起來。\n" + "字".repeat(1000), true).some((issue) => issue.includes("第一段沒有用")), "第一段缺少想像／你要列 major");
assert.ok(storyHardIssues("標題\n\n你把杯子放在桌上。\n\n你又拿起那個杯子。\n\n最後把杯子放回桌上。\n" + "字".repeat(1501), true).some((issue) => issue.includes("超過 1500")), "正文超過上限要列 major");
assert.ok(storyHardIssues("標題\n\n1998 年日本便當店的事件。\n" + "字".repeat(1100), true).some((issue) => issue.includes("真實事件")));
assert.equal(storyHardIssues("標題\n\n如果你是 1990 年 3 月 15 日生，先把生日寫下來。\n" + "字".repeat(1000), true).some((issue) => issue.includes("真實事件")), false, "假設生日不可被當成真實事件");
assert.ok(storyHardIssues("標題\n\n你先看，你把不屬於自己的事，也順手接了過來。\n" + "字".repeat(1000), true).some((issue) => issue.includes("逐句修正改反原意")), "ABL 缺少有沒有且意思被改反要列 major");

const slot = nextStoryScheduleSlot({
  brandId: "nas",
  originalScheduledAt: "2026-12-26T04:10:00.000Z",
  now: "2026-12-26T03:00:00.000Z",
  occupied: [
    { brandId: "nas", scheduledAt: "2026-12-26T12:10:00.000Z" },
    { brandId: "nas", scheduledAt: "2026-12-26T04:10:00.000Z" },
  ],
});
assert.equal(slot, "2026-12-27T04:10:00.000Z", "原時段被占後找本週下一個空位");
assert.equal(nextStoryScheduleSlot({ brandId: "nas", now: "2026-12-27T13:00:00.000Z", occupied: [] }), null, "本週已無空位不排下週");

const tickSource = readFileSync("src/app/api/auto-pipeline/tick/route.ts", "utf8");
const routeSource = readFileSync("src/app/api/auto-pipeline/route.ts", "utf8");
const previewSource = readFileSync("src/app/api/auto-pipeline/story-preview/route.ts", "utf8");
const generateSource = readFileSync("src/lib/auto-generate.ts", "utf8");
assert.ok(tickSource.includes("if (storyMode)") && tickSource.includes('status: "manual"'), "故事稿生成完成後停在待確認");
assert.ok(tickSource.includes("generated.storyBlueprint") && tickSource.includes("blueprint"), "故事招式藍圖要寫進 experiment_json.story");
assert.ok(routeSource.includes("story_approve") && routeSource.includes("nextStoryScheduleSlot"), "通過故事稿只走當週空位排程");
assert.ok(routeSource.includes("isStoryModeEnabled()") && routeSource.includes("weeklyStory"), "故事旗標關閉時週批次不挑故事稿");
assert.ok(previewSource.includes("isValidToken") && previewSource.includes("generateFacebookDraft") && previewSource.includes("只跑正式模型流程"), "預演 API 需管理者驗證並沿用正式模型流程");
assert.ok(previewSource.includes("不接受保底稿") && !previewSource.includes("pipelineDb"), "預演 API 不可使用保底稿或寫資料表");
assert.ok(previewSource.includes("modelProvider: configuredProvider"), "預演 API 要直接指定模型，避免讀 Supabase 設定");
assert.ok(previewSource.includes("draft_provider") && previewSource.includes("rewrite_providers") && previewSource.includes("repair_providers"), "預演 API 要分列三種 provider");
assert.ok(generateSource.includes("STORY_PREVIEW_OFFLINE 只允許測試環境") && generateSource.includes("isStoryPreviewOfflineAllowed()"), "正式生成讀到保底旗標時必須報錯，不能補模板稿");
assert.ok(generateSource.includes("callStoryRevisionText") && generateSource.includes("auditAndRepairStoryBlueprint"), "故事重寫／修句與藍圖檢查要走專用模型路由");
const storyPreviewPage = readFileSync("src/app/story-preview/page.tsx", "utf8");
const storyPreviewWorkspace = readFileSync("src/components/StoryPreviewWorkspace.tsx", "utf8");
assert.ok(storyPreviewPage.includes("isValidToken") && storyPreviewPage.includes('redirect("/login")'), "故事預演頁要沿用登入保護");
assert.ok(storyPreviewWorkspace.includes("/api/auto-pipeline/story-preview") && storyPreviewWorkspace.includes('credentials: "same-origin"') && storyPreviewWorkspace.includes("setBusy(true)"), "故事預演頁要用同網域登入 fetch 並鎖定按鈕");
const attentionSource = readFileSync("src/lib/needs-attention.ts", "utf8");
const attentionPage = readFileSync("src/app/needs-attention/page.tsx", "utf8");
assert.ok(attentionSource.includes("experiment_json") && attentionSource.includes("故事稿｜手法"), "待處理中心要列故事稿與手法");
assert.ok(attentionPage.includes("new URLSearchParams(window.location.search).get(\"jobId\")"), "待處理中心要支援 Telegram 的 jobId 直選");
assert.ok(attentionPage.includes("story_approve") && attentionPage.includes("story_rewrite"), "待處理中心要沿用故事稿通過／退回重寫按鈕");
assert.ok(tickSource.includes("ek-article-dashboard.onrender.com/needs-attention?jobId="), "Telegram 故事稿通知要附正式站連結");

console.log("story-craft tests passed");
