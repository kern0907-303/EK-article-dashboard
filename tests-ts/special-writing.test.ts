import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MOVIE_CARD_BY_ID, movieCardsForBrand } from "../src/features/special-writing/movie-echo/movie-cards";
import { MOVIE_ECHO_DEMO_TEXT } from "../src/features/special-writing/movie-echo/demo";
import { buildMovieEchoWritingPrompt } from "../src/features/special-writing/movie-echo/prompt";
import { checkMovieEchoProgramRules, parseMovieEchoAudit, pickBestMovieEchoVersion } from "../src/features/special-writing/movie-echo/check";
import { SPECIAL_WRITING_REGISTRY } from "../src/features/special-writing/registry";
import { enforceCopyRules } from "../src/lib/quality-gate";

const sourceTopic = "《艾瑞克的數字課》36堂，每堂不到20分鐘；免費算：erickfirm.com/nas/calculator；課程介紹：erickfirm.com/nas/course。";

assert.equal(SPECIAL_WRITING_REGISTRY.length, 1);
assert.equal(SPECIAL_WRITING_REGISTRY[0].id, "movie-echo");
assert.ok(movieCardsForBrand("i8").length >= 3);
assert.deepEqual(MOVIE_CARD_BY_ID.IO1.roleSourceUrls.length > 0, true);
assert.deepEqual(MOVIE_CARD_BY_ID.RAT.roleSourceUrls.length > 0, true);
assert.deepEqual(MOVIE_CARD_BY_ID.LIO.roleSourceUrls, []);
assert.equal(checkMovieEchoProgramRules(MOVIE_ECHO_DEMO_TEXT, MOVIE_CARD_BY_ID.KFP, sourceTopic).problems.length, 0, "示範稿應通過程式檢查");
assert.ok(enforceCopyRules(`${MOVIE_ECHO_DEMO_TEXT}\n`, "facebook").text.endsWith("以上故事純屬虛構，如有雷同，純屬巧合。"));

const missingPerson = parseMovieEchoAudit(
  JSON.stringify({ problems: [], daily_person: "宜芳" }),
  "電影裡阿波看懂了自己的方法。",
  MOVIE_CARD_BY_ID.KFP,
);
assert.equal(missingPerson.complete, false, "daily_person 不在正文要失敗");

const filmRole = parseMovieEchoAudit(
  JSON.stringify({ problems: [], daily_person: "阿波" }),
  "阿波在廚房看見包子。",
  MOVIE_CARD_BY_ID.KFP,
);
assert.equal(filmRole.complete, false, "daily_person 是電影角色要失敗");

const incomplete = parseMovieEchoAudit("{\"problems\":[", "正文", MOVIE_CARD_BY_ID.KFP);
assert.equal(incomplete.complete, false);

const complete = parseMovieEchoAudit(
  `前言說明\n${JSON.stringify({ problems: [{ item: "開頭沒有動作", sentence: "廚房裡乒乒乓乓。", fix: "補上動作" }], daily_person: "宜芳" })}`,
  "廚房裡乒乒乓乓。宜芳下班打開課本。",
  MOVIE_CARD_BY_ID.KFP,
);
assert.equal(complete.complete, true);
assert.equal(complete.problems[0].sentence, "廚房裡乒乒乓乓。");

const picked = pickBestMovieEchoVersion([
  { text: "第一版", problems: [{ item: "a", sentence: "", fix: "" }] },
  { text: "第二版", problems: [] },
]);
assert.equal(picked.text, "第二版");
assert.equal(pickBestMovieEchoVersion([
  { text: "第一版", problems: [{ item: "a", sentence: "", fix: "" }] },
  { text: "第二版", problems: [{ item: "b", sentence: "", fix: "" }] },
]).text, "第二版", "同分要選較後版本");

const kfpPrompt = buildMovieEchoWritingPrompt({ brand: "nas", topic: "看懂自己", movie: MOVIE_CARD_BY_ID.KFP });
assert.ok(kfpPrompt.includes("不提供示範稿"));
assert.ok(!kfpPrompt.includes("阿波偷吃餅乾那天"));
const otherPrompt = buildMovieEchoWritingPrompt({ brand: "abl", topic: "讓情緒被看見", movie: MOVIE_CARD_BY_ID.IO1 });
assert.ok(otherPrompt.includes("示範稿只學節奏"));
assert.ok(otherPrompt.includes("第一行先寫文章標題"));

const featureFiles = [
  "src/features/special-writing/registry.ts",
  "src/features/special-writing/movie-echo/check.ts",
  "src/features/special-writing/movie-echo/prompt.ts",
  "src/features/special-writing/movie-echo/service.ts",
];
for (const file of featureFiles) {
  const source = readFileSync(file, "utf8");
  assert.ok(!source.includes("@/lib/article-review"), `${file} 不可接 22 型審稿`);
  assert.ok(!source.includes("@/lib/sentence-repair"), `${file} 不可接逐句修正`);
}
assert.ok(!readFileSync("src/data/skills/flow-structures.ts", "utf8").includes("special-writing"));
console.log("special writing tests passed");
