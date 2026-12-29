import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enforceCopyRules, gateBlockers, runQualityGate } from "../src/lib/quality-gate";
import { MOVIE_CARD_BY_ID } from "../src/features/special-writing/movie-echo/movie-cards";
import { MOVIE_ECHO_DEMO, MOVIE_ECHO_DEMO_TEXT } from "../src/features/special-writing/movie-echo/demo";
import { buildMovieEchoAuditPrompt, buildMovieEchoWritingPrompt } from "../src/features/special-writing/movie-echo/prompt";
import { checkMovieEchoProgramRules, comparisonSentences, movieEchoDraftToText, parseMovieEchoAudit, parseMovieEchoDraft, pickBestMovieEchoVersion } from "../src/features/special-writing/movie-echo/check";
import { fallbackMovieRecommendations, parseMovieRecommendationResponse } from "../src/features/special-writing/movie-echo/movie-recommender";
import { SPECIAL_WRITING_REGISTRY } from "../src/features/special-writing/registry";

const sourceTopic = "《艾瑞克的數字課》36堂，每堂不到20分鐘；免費算：erickfirm.com/nas/calculator；課程介紹：erickfirm.com/nas/course。";

// A1：固定聲明在最後一行可以送出，中間出現仍是 blocker。
assert.equal(SPECIAL_WRITING_REGISTRY.length, 1);
assert.equal(SPECIAL_WRITING_REGISTRY[0].id, "movie-echo");
assert.equal(gateBlockers(enforceCopyRules(MOVIE_ECHO_DEMO_TEXT, "facebook").blockers).length, 0);
const middleDisclaimer = `${MOVIE_ECHO_DEMO.title}\n\n以上故事純屬虛構，如有雷同，純屬巧合。\n\n${MOVIE_ECHO_DEMO.body}\n\n#生命數字 #自我探索 #人生節奏\n\n以上故事純屬虛構，如有雷同，純屬巧合。`;
assert.ok(gateBlockers(runQualityGate(middleDisclaimer, { platform: "facebook" })).some((item) => item.code === "disclaimer"));

// A2：假模型會依題目挑不同的三部，最近使用的排最後；失敗才走關鍵字。
const recommendationOne = { recommendations: parseMovieRecommendationResponse(JSON.stringify({ recommendations: [{ id: "KFP", reason: "教法從孩子的反應重新找。" }, { id: "GWH", reason: "看見天賦後面的害怕。" }, { id: "MOA", reason: "家裡期待和孩子想走的路。" }] }), { brand: "nas", topic: "孩子怎麼教都教不會" }) };
const recommendationTwo = { recommendations: parseMovieRecommendationResponse(JSON.stringify({ recommendations: [{ id: "LIO", reason: "把背著的過去放回原位。" }, { id: "SOUL", reason: "達成目標後重新看日常。" }, { id: "KFP", reason: "換一種方法看見能做的事。" }] }), { brand: "nas", topic: "明明很努力，卻一直覺得自己還不夠好", recentIds: ["KFP"] }) };
assert.deepEqual(recommendationOne.recommendations.map((item) => item.movie.id), ["KFP", "GWH", "MOA"]);
assert.deepEqual(recommendationTwo.recommendations.map((item) => item.movie.id), ["LIO", "SOUL", "KFP"]);
assert.equal(recommendationTwo.recommendations.at(-1)?.recentlyUsed, true);
assert.equal(parseMovieRecommendationResponse(JSON.stringify({ recommendations: [{ id: "KFP", reason: "a" }, { id: "GWH", reason: "b" }, { id: "MOA", reason: "c" }] }), { brand: "nas", topic: "孩子" }).length, 3);
assert.equal(fallbackMovieRecommendations({ brand: "nas", topic: "孩子怎麼教都教不會" }).length, 3);

// A3：模型輸出固定三欄 JSON，檢查直接使用 title/body/hashtags。
const parsedDraft = parseMovieEchoDraft(JSON.stringify({ title: "廚房裡那個方法，終於被看見", body: "阿波在廚房裡找到自己的方法。\n\n宜芳下班後打開課本。", hashtags: ["生命數字", "自我探索", "學習方法"] }));
assert.ok(parsedDraft.draft);
assert.equal(parsedDraft.draft?.title, "廚房裡那個方法，終於被看見");
assert.ok(movieEchoDraftToText(parsedDraft.draft!, false).startsWith("廚房裡那個方法，終於被看見\n\n"));
assert.equal(parseMovieEchoDraft(JSON.stringify({ title: "短", body: "正文", hashtags: ["測試", "文章", "標籤"] })).draft, null);

// A4：兩句以內通過，第三句起才逐句列出。
const comparisonDraft = { title: "廚房裡那個方法，終於被看見", body: "《功夫熊貓》裡阿波看見包子。\n\n宜芳打開課本。\n\n不是努力，而是方法。不是快，是慢。不是等待，而是動手。\n\n包子回到桌上。", hashtags: ["生命數字", "自我探索", "方法"] };
assert.equal(comparisonSentences(comparisonDraft.body).length, 3);
const comparisonResult = checkMovieEchoProgramRules(comparisonDraft, MOVIE_CARD_BY_ID.KFP, sourceTopic);
assert.equal(comparisonResult.problems.filter((item) => item.item === "明確對比句超過兩句").length, 3);

// A5：每一版綁自己的程式檢查與模型檢查，不能拿最後一版套到前一版。
const programA = checkMovieEchoProgramRules(MOVIE_ECHO_DEMO, MOVIE_CARD_BY_ID.KFP, sourceTopic);
const programB = { ...programA, problems: [{ item: "第二版問題", sentence: "", fix: "" }], hardHits: ["第二版問題"], severity: "major" as const };
const auditA = { complete: true, problems: [], dailyPerson: "宜芳", movieFacts: [] };
const auditB = { complete: true, problems: [{ item: "第二版模型問題", sentence: "", fix: "" }], dailyPerson: "宜芳", movieFacts: [] };
const picked = pickBestMovieEchoVersion([
  { draft: MOVIE_ECHO_DEMO, program: programB, audit: auditB, problems: [...programB.problems, ...auditB.problems] },
  { draft: MOVIE_ECHO_DEMO, program: programA, audit: auditA, problems: [] },
]);
assert.equal(picked.audit, auditA);

// A6：資料卡外的電影句子會被模型檢查結果列出，且 card_evidence 必須真的在卡片裡。
const unsupportedAudit = parseMovieEchoAudit(JSON.stringify({
  problems: [],
  daily_person: "宜芳",
  movie_facts: [
    { sentence: "這是電影《功夫熊貓》裡的一幕。", card_evidence: "熊貓阿波在麵店長大" },
    { sentence: "阿波在月台等車。", card_evidence: "" },
  ],
}), MOVIE_ECHO_DEMO, MOVIE_CARD_BY_ID.KFP);
assert.equal(unsupportedAudit.complete, true);
assert.ok(unsupportedAudit.problems.some((item) => item.item === "電影情節超出資料卡"));

// A7：新版示範稿沒有分隔線例外，也不靠固定句例外；最後聲明可通過。
assert.ok(!MOVIE_ECHO_DEMO_TEXT.includes("──"));
assert.equal(checkMovieEchoProgramRules(MOVIE_ECHO_DEMO, MOVIE_CARD_BY_ID.KFP, sourceTopic).problems.length, 0, "新版示範稿應在沒有例外的情況下通過");
assert.equal(enforceCopyRules(MOVIE_ECHO_DEMO_TEXT, "facebook").blockers.length, 0);

// A8：日常人物只採模型 daily_person，正文沒有或是電影角色都不能完成。
const missingPerson = parseMovieEchoAudit(JSON.stringify({ problems: [], daily_person: "宜芳", movie_facts: [] }), { ...MOVIE_ECHO_DEMO, body: "電影裡阿波看見自己的方法。" }, MOVIE_CARD_BY_ID.KFP);
assert.equal(missingPerson.complete, false);
const filmRole = parseMovieEchoAudit(JSON.stringify({ problems: [], daily_person: "阿波", movie_facts: [] }), { ...MOVIE_ECHO_DEMO, body: "阿波在廚房看見包子。" }, MOVIE_CARD_BY_ID.KFP);
assert.equal(filmRole.complete, false);

// 提示詞與隔離。
const kfpPrompt = buildMovieEchoWritingPrompt({ brand: "nas", topic: "看懂自己", movie: MOVIE_CARD_BY_ID.KFP });
assert.ok(kfpPrompt.includes('"title":""') && kfpPrompt.includes('"body":""') && kfpPrompt.includes('"hashtags"'));
assert.ok(kfpPrompt.includes("不提供示範稿"));
const otherPrompt = buildMovieEchoWritingPrompt({ brand: "abl", topic: "讓情緒被看見", movie: MOVIE_CARD_BY_ID.IO1 });
assert.ok(otherPrompt.includes("一段一到三句") && otherPrompt.includes("抽象詞"));
assert.ok(buildMovieEchoAuditPrompt(MOVIE_ECHO_DEMO.body, MOVIE_CARD_BY_ID.KFP).includes("movie_facts"));
for (const file of ["src/features/special-writing/registry.ts", "src/features/special-writing/movie-echo/check.ts", "src/features/special-writing/movie-echo/prompt.ts", "src/features/special-writing/movie-echo/service.ts"]) {
  const source = readFileSync(file, "utf8");
  assert.ok(!source.includes("@/lib/article-review"), `${file} 不可接 22 型審稿`);
  assert.ok(!source.includes("@/lib/sentence-repair"), `${file} 不可接逐句修正`);
}
assert.ok(!readFileSync("src/data/skills/flow-structures.ts", "utf8").includes("special-writing"));
console.log("special writing tests passed");
