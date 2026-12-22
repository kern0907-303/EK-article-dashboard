import assert from "node:assert/strict";
import { isStoryModeEnabled, isStoryPreviewOfflineAllowed, isWeeklyResearchBatch, mergeStoryExperiment, selectStoryEntries, STORY_TECHNIQUES, buildStoryBlueprintPrompt, buildStoryCraftPrompt, filterStoryFictionFacts, storyHardIssues } from "../src/data/skills/story-craft";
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
assert.ok(buildStoryBlueprintPrompt({ brand: "NAS", technique: STORY_TECHNIQUES[0], material: "一位女性在飯桌上聽見一句話" }).includes("STORY_BLUEPRINT_JSON_V1"));
assert.equal(prompt.includes("sources.md"), false);
assert.equal(prompt.includes("http"), false);
assert.equal(filterStoryFictionFacts(["想像你走進辦公室。", "1897 年某公司成立。"], true).length, 1);
assert.ok(storyHardIssues("標題\n\n你把杯子放在桌上。\n\n你又拿起那個杯子。\n\n最後把杯子放回桌上。", true).some((issue) => issue.includes("不足 1000 字")));
assert.ok(storyHardIssues("標題\n\n你把杯子放在桌上。\n\n你又拿起那個杯子。\n\n最後把杯子放回桌上。\n" + "字".repeat(1000), true).length === 0, "合格長度、細節與回扣不應被故事硬檢查擋下");
assert.ok(storyHardIssues("標題\n\n1998 年日本便當店的事件。\n" + "字".repeat(1100), true).some((issue) => issue.includes("真實事件")));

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
assert.ok(generateSource.includes("STORY_PREVIEW_OFFLINE 只允許測試環境") && generateSource.includes("isStoryPreviewOfflineAllowed()"), "正式生成讀到保底旗標時必須報錯，不能補模板稿");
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
