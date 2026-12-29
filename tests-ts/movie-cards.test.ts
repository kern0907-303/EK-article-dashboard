import assert from "node:assert/strict";
import { checkD8ProgramRules, MOVIE_CARDS, MOVIE_CARDS_BY_BRAND, movieCardDirective, findMovieCard, findMovieCardForBrand, moviePlotRatioWarning } from "../src/data/skills/movie-cards";
import { unverifiedCitations, stripUnapprovedCitations } from "../src/lib/quality-gate";
import { fallbackMovieRecommendations, recommendMovies } from "../src/lib/movie-recommender";

async function main() {
  assert.equal(MOVIE_CARDS.length, 24);
  assert.equal(MOVIE_CARDS_BY_BRAND.nas.length, 8);
  assert.equal(MOVIE_CARDS_BY_BRAND.abl.length, 8);
  assert.equal(MOVIE_CARDS_BY_BRAND.i8.length, 8);
  assert.equal(new Set(MOVIE_CARDS.map((movie) => movie.id)).size, 24);
  assert.ok(MOVIE_CARDS.every((movie) => movie.roleNamesVerified && movie.roleNames.length && movie.roleSourceUrls.length), "每部電影都要有角色名來源清單");
  const kfp = findMovieCard("KFP");
  assert.equal(kfp?.title, "功夫熊貓");
  assert.equal(findMovieCardForBrand("KFP", "nas")?.id, "KFP");
  assert.equal(findMovieCardForBrand("KFP", "abl"), null, "品牌不符不得沿用舊選擇");
  assert.equal(findMovieCardForBrand("不存在的電影", "nas"), null, "片名錯誤不得選定");
  assert.match(moviePlotRatioWarning("《功夫熊貓》\n\n包子\n\n功夫熊貓\n\n包子", kfp!), /提醒/u);
  assert.ok(movieCardDirective(kfp!).includes("查證過的來源"));
  assert.ok(movieCardDirective(kfp!).includes("不要刪、不要標需查證"));
  assert.ok(movieCardDirective(kfp!).includes("角色稱呼（已核對）"));
  const d8Check = checkD8ProgramRules("標題\n\n功夫熊貓裡阿波找到包子。\n\n阿明把紙放在桌上。\n\n最後他拿起包子。", kfp!);
  assert.ok(d8Check.firstThreeContainMovie && d8Check.objectInFirstHalf && d8Check.objectInLastThree && d8Check.dailyNamedPerson);
  assert.deepEqual(unverifiedCitations("正文提到《功夫熊貓》。", null, ["功夫熊貓"]), []);
  assert.deepEqual(unverifiedCitations("正文提到《某本未查證的書》。", null, ["功夫熊貓"]), ["某本未查證的書"]);
  assert.deepEqual(stripUnapprovedCitations("正文提到《功夫熊貓》。", ["另一部書"], ["功夫熊貓"]).removed, []);
  const recent = fallbackMovieRecommendations({ brand: "nas", topic: "天賦與方法", recentIds: ["KFP", "SOUL", "GHD", "GWH"] });
  assert.equal(recent.length, 3);
  assert.ok(!recent.some((item) => ["KFP", "SOUL", "GHD", "GWH"].includes(item.movie.id)), "自動避開最近四部仍有候選");
  const mocked = await recommendMovies({ brand: "abl", topic: "焦慮", callModel: async () => ({ text: JSON.stringify([{ id: "IO1", reason: "情緒被看見" }]), calls: [] }) });
  assert.equal(mocked.recommendations.length, 3, "模型不足三部時用關鍵字補滿");
  assert.ok(mocked.recommendations.every((item) => item.movie.brands.includes("abl")));
  const manualRecent = await recommendMovies({ brand: "abl", topic: "情緒", recentIds: ["IO1"], callModel: async () => ({ text: JSON.stringify([{ id: "IO1", reason: "最近用過" }, { id: "IO2", reason: "焦慮" }, { id: "FRZ", reason: "關係" }]), calls: [] }) });
  assert.equal(manualRecent.recommendations.at(-1)?.movie.id, "IO1", "手動推薦最近用過的要排最後");
  console.log("movie-cards ok");
}

void main();
