import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyMechanicalFixes, enforceCopyRules, gateBlockers, runQualityGate } from "../src/lib/quality-gate";
import { MOVIE_CARD_BY_ID } from "../src/features/special-writing/movie-echo/movie-cards";
import { MOVIE_ECHO_DEMO_TEXT } from "../src/features/special-writing/movie-echo/demo";
import { buildMovieEchoAuditPrompt, buildMovieEchoRepairPrompt, buildMovieEchoWritingPrompt } from "../src/features/special-writing/movie-echo/prompt";
import { applyMovieEchoFixes, checkMovieEchoProgramRules, comparisonSentences, parseMovieEchoAudit, parseMovieEchoDraft, parseMovieEchoFixes } from "../src/features/special-writing/movie-echo/check";
import { cleanMovieEchoDraft, retainUnresolvedAuditProblems } from "../src/features/special-writing/movie-echo/service";
import { fallbackMovieRecommendations, parseMovieRecommendationResponse } from "../src/features/special-writing/movie-echo/movie-recommender";
import { SPECIAL_WRITING_REGISTRY } from "../src/features/special-writing/registry";

const sourceTopic = "《艾瑞克的數字課》36堂，每堂不到20分鐘；免費算：erickfirm.com/nas/calculator；課程介紹：erickfirm.com/nas/course。";
const card = MOVIE_CARD_BY_ID.KFP;

// A：三步流程的純函式契約：初稿 JSON、電影卡審查 JSON、只替換被點名的原句。
assert.equal(SPECIAL_WRITING_REGISTRY.length, 1);
assert.deepEqual(parseMovieEchoDraft(JSON.stringify({ title: "廚房裡那個方法，終於被看見", body: "阿波在廚房裡找到自己的方法。", hashtags: ["生命數字", "自我探索", "學習方法"] })).draft?.title, "廚房裡那個方法，終於被看見");
assert.equal(parseMovieEchoFixes('{"fixes":[{"original":"原句","replacement":"新句"}]}').fixes?.[0].replacement, "新句");
const sourceDraft = { title: "廚房裡那個方法，終於被看見", body: "第一句保留。\n\n被點名的句子。\n\n被點名的句子。", hashtags: ["生命數字", "自我探索", "方法"] };
const applied = applyMovieEchoFixes(sourceDraft, [
  { original: "第一句保留。", replacement: "第一句不該被碰。" },
  { original: "被點名的句子。", replacement: "改好的句子。" },
  { original: "不存在的句子。", replacement: "不應出現。" },
]);
assert.equal(applied.draft.body, "第一句不該被碰。\n\n被點名的句子。\n\n被點名的句子。", "只替換唯一命中的原句，重複原句跳過");
assert.equal(applied.changed.length, 1);
assert.ok(applied.skipped.some((item) => item.reason === "原句出現不只一次"));
const uniqueApplied = applyMovieEchoFixes({ ...sourceDraft, body: "第一句保留。\n\n被點名的句子。" }, [{ original: "被點名的句子。", replacement: "改好的句子。" }]);
assert.equal(uniqueApplied.draft.body, "第一句保留。\n\n改好的句子。");
assert.deepEqual(uniqueApplied.changed, [{ original: "被點名的句子。", replacement: "改好的句子。" }]);
const dollarFix = applyMovieEchoFixes({ ...sourceDraft, body: "價格 $1。" }, [{ original: "價格 $1。", replacement: "價格 $2。" }]);
assert.equal(dollarFix.draft.body, "價格 $2。", "$ 不得被 String.replace 當成替換語法");
const unresolved = retainUnresolvedAuditProblems({ complete: true, problems: [{ item: "卡片外情節", sentence: "仍在正文。", fix: "改掉", mustFix: true }, { item: "已經消失", sentence: "不在了。", fix: "改掉", mustFix: true }], dailyPerson: "", movieFacts: [] }, "標題\n\n仍在正文。");
assert.equal(unresolved.length, 1);
const cleaned = cleanMovieEchoDraft({ title: "標題", body: "第一段——第二段。\n---\n以上故事純屬虛構，如有雷同，純屬巧合。", hashtags: ["測試", "電影", "故事"] });
assert.equal(cleaned.body, "第一段，第二段。", "初稿清理要移除破折號、分隔線與模型聲明");

// B：模型選擇、上限與快取 token 都納入費用估算；電影呼應不讀 ANTHROPIC_MODEL。
const modelSource = readFileSync("src/features/special-writing/movie-echo/model.ts", "utf8");
assert.ok(modelSource.includes("SPECIAL_WRITING_MODEL || \"claude-opus-5-6\""));
assert.ok(modelSource.includes('purpose === "audit" ? "claude-sonnet-4-6"'));
assert.ok(modelSource.includes("cacheCreationInputTokens") && modelSource.includes("cacheReadInputTokens"));
assert.ok(modelSource.includes("output_config") && modelSource.includes("effort: \"medium\""));
assert.ok(modelSource.includes("max_tokens") && modelSource.includes("240_000"));
assert.ok(!modelSource.includes("ANTHROPIC_MODEL"));

// C：提示詞只把電影卡當劇情來源，且清楚說明動作可保留、卡片外情節要列出。
const writingPrompt = buildMovieEchoWritingPrompt({ brand: "nas", topic: "看懂自己", movie: card });
assert.ok(writingPrompt.includes("電影資料卡是唯一劇情來源"));
assert.ok(writingPrompt.includes("正文大約 1000 到 1400 字"));
assert.ok(writingPrompt.includes("改寫前後的例子"));
assert.ok(!writingPrompt.includes("一段一到三句"));
const auditPrompt = buildMovieEchoAuditPrompt("辛巴搖頭，不敢看娜娜。", card);
assert.ok(auditPrompt.includes("動作、表情、心情的描寫不算卡片以外的情節"));
assert.ok(auditPrompt.includes("萊莉跑進爸媽的房間"));
const repairPrompt = buildMovieEchoRepairPrompt("原句。", [{ item: "卡片外情節", sentence: "原句。", fix: "只改這一句" }], card);
assert.ok(repairPrompt.includes('"fixes"'));
assert.ok(repairPrompt.includes("其他段落一個字都不要動"));

// D5：免責聲明只有最後一行才保留；中間那句仍由機械修正移除。
const middleDisclaimer = `標題\n\n中間正文\n\n以上故事純屬虛構，如有雷同，純屬巧合。\n\n結尾正文\n\n以上故事純屬虛構，如有雷同，純屬巧合。`;
const gate = runQualityGate(middleDisclaimer, { platform: "facebook" });
assert.equal(gateBlockers(gate).some((item) => item.code === "disclaimer"), true);
const fixedDisclaimer = applyMechanicalFixes(middleDisclaimer).text;
assert.equal(fixedDisclaimer.includes("中間正文"), true);
assert.equal(fixedDisclaimer.match(/以上故事純屬虛構，如有雷同，純屬巧合。/gu)?.length, 1);
assert.equal(enforceCopyRules(MOVIE_ECHO_DEMO_TEXT, "facebook").blockers.length, 0);

// 程式檢查：參考項目不會變成一定要改；破折號、紅線與品質關卡才是必修。
const comparisonDraft = { title: "廚房裡那個方法，終於被看見", body: "《功夫熊貓》裡阿波看見包子。\n\n不是努力，而是方法。不是快，是慢。不是等待，而是動手。\n\n包子回到桌上。", hashtags: ["生命數字", "自我探索", "方法"] };
const comparisonResult = checkMovieEchoProgramRules(comparisonDraft, card, sourceTopic);
assert.ok(comparisonSentences(comparisonDraft.body).length >= 3);
assert.ok(comparisonResult.referenceProblems.some((item) => item.item.includes("對比句")));
const dashResult = checkMovieEchoProgramRules({ ...comparisonDraft, body: "《功夫熊貓》裡阿波—看見包子。" }, card, sourceTopic);
assert.ok(dashResult.mustFixProblems.some((item) => item.item === "正文含破折號"));

// 模型審查只接受正文原句，card_evidence 找不到時列為一定要改。
const unsupportedAudit = parseMovieEchoAudit(JSON.stringify({ movie_facts: [
  { sentence: "《功夫熊貓》裡阿波看見包子。", card_evidence: "熊貓阿波" },
  { sentence: "阿波在月台等車。", card_evidence: "" },
] }), comparisonDraft, card);
assert.equal(unsupportedAudit.complete, true);
assert.ok(unsupportedAudit.problems.some((item) => item.item === "電影情節超出資料卡"));
const malformedAudit = parseMovieEchoAudit("不是 JSON", comparisonDraft, card);
assert.equal(malformedAudit.complete, false);

// D1-D4：頁面以三個請求串接，不用假計時器；草稿保存品牌／題目／電影，手動修改有 debounce。
const pageSource = readFileSync("src/app/special-writing/page.tsx", "utf8");
assert.ok(!pageSource.includes("setInterval"));
assert.ok(pageSource.includes('request("draft"') && pageSource.includes('request("audit"') && pageSource.includes('request("repair"'));
assert.ok(pageSource.includes("DRAFT_KEY") && pageSource.includes("brandId") && pageSource.includes("selectedMovieId"));
assert.ok(pageSource.includes("window.setTimeout") && pageSource.includes(", 500"));
assert.ok(pageSource.includes("result?.brand || brand"));
assert.ok(pageSource.includes("action: \"recheck\""));
assert.ok(pageSource.includes("連線中斷，稿子已經存好，請按重新檢查"));
assert.ok(pageSource.includes("workspaceBrandId") && pageSource.includes('DAILY_NAMES_KEY'));
assert.ok(pageSource.includes('result.status === "檢查沒有完成"'));
assert.ok(pageSource.includes('isDirty && result.status === "可以用"'));
assert.ok(pageSource.includes('[editable, result, brand, topic, isDirty]'));
const routeSource = readFileSync("src/app/api/special-writing/movie-echo/route.ts", "utf8");
assert.ok(routeSource.includes("success: result.success"));
assert.ok(!routeSource.includes("{ success: true, ...(await createMovieEchoDraft"));

// 22 型不能被電影呼應檔案接管，且提示與模型設定不應讀 ANTHROPIC_MODEL。
for (const file of ["src/features/special-writing/registry.ts", "src/features/special-writing/movie-echo/check.ts", "src/features/special-writing/movie-echo/prompt.ts", "src/features/special-writing/movie-echo/service.ts"]) {
  const source = readFileSync(file, "utf8");
  assert.ok(!source.includes("@/lib/article-review"), `${file} 不可接 22 型審稿`);
  assert.ok(!source.includes("@/lib/sentence-repair"), `${file} 不可接逐句修正`);
}
assert.ok(!readFileSync("src/features/special-writing/movie-echo/model.ts", "utf8").includes("ANTHROPIC_MODEL"));
assert.ok(!readFileSync("src/data/skills/flow-structures.ts", "utf8").includes("special-writing"));
assert.equal(parseMovieRecommendationResponse(JSON.stringify({ recommendations: [{ id: "KFP", reason: "a" }, { id: "GWH", reason: "b" }, { id: "MOA", reason: "c" }] }), { brand: "nas", topic: "孩子" }).length, 3);
assert.equal(fallbackMovieRecommendations({ brand: "nas", topic: "孩子怎麼教都教不會" }).length, 3);
console.log("special writing tests passed");
