import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { repairNamedSentences, sentenceRepairTargets, type SentenceRepairModelInput } from "../src/lib/sentence-repair";

const source = readFileSync("src/lib/sentence-repair.ts", "utf8");
assert.match(source, /reviseMode:\s*true/);
assert.doesNotMatch(source, /callAnthropic|preferredProvider\s*:\s*["']anthropic/u);

(async () => {
const text = [
  "標題不是努力不夠，而是判斷標準沒有立好。",
  "",
  "第一個念頭常是法規綁手綁腳。",
  "",
  "不是能力不夠，而是流程從來沒有寫清楚。",
  "",
  "表面上只是忙亂，其實關鍵在分工沒有對齊。",
  "",
  "保留這一段，其他字元不能動。",
].join("\n");

const targets = sentenceRepairTargets(text, "i8");
assert.deepEqual(targets, [
  { original: "標題不是努力不夠，而是判斷標準沒有立好。", category: "title" },
  { original: "表面上只是忙亂，其實關鍵在分工沒有對齊。", category: "comparison" },
]);

const replacements: Record<string, string> = {
  "標題不是努力不夠，而是判斷標準沒有立好。": "標題真正的問題在判斷標準沒有立好。",
  "表面上只是忙亂，其實關鍵在分工沒有對齊。": "忙亂只是表面，真正要補的是分工對齊。",
};
const seen: SentenceRepairModelInput[] = [];
const model = async (input: SentenceRepairModelInput) => {
  seen.push(input);
  return { replacement: replacements[input.target.original], provider: "openai" as const };
};
const repaired = await repairNamedSentences(text, targets, { model });
assert.equal(repaired.repairs, 2);
assert.equal(repaired.comparison, 1);
assert.equal(repaired.title, 1);
assert.deepEqual(repaired.providers, ["openai"]);
assert.equal(repaired.text, [
  "標題真正的問題在判斷標準沒有立好。",
  "",
  "第一個念頭常是法規綁手綁腳。",
  "",
  "不是能力不夠，而是流程從來沒有寫清楚。",
  "",
  "忙亂只是表面，真正要補的是分工對齊。",
  "",
  "保留這一段，其他字元不能動。",
].join("\n"));
assert.equal(seen[0].previous, "");
assert.equal(seen[0].next, "第一個念頭常是法規綁手綁腳。");

const duplicate = await repairNamedSentences("同一句不是這樣，而是那樣。同一句不是這樣，而是那樣。", [
  { original: "同一句不是這樣，而是那樣。", category: "comparison" },
], { model: async () => ({ replacement: "不應該被替換。", provider: "gemini" as const }) });
assert.equal(duplicate.repairs, 0);
assert.equal(duplicate.skipped, 1);
assert.match(duplicate.notes[0], /不只一次/);

const noChange = await repairNamedSentences("原句。", [
  { original: "原句。", category: "comparison" },
], { model: async () => ({ replacement: "", provider: "openai" as const }) });
assert.equal(noChange.repairs, 0);
assert.equal(noChange.text, "原句。");
assert.equal(noChange.skipped, 1);

const newContrast = await repairNamedSentences("原句不是表面，而是核心。", [
  { original: "原句不是表面，而是核心。", category: "comparison" },
], { model: async () => ({ replacement: "新的句子不是表面，而是核心。", provider: "openai" as const }) });
assert.equal(newContrast.repairs, 0);
assert.equal(newContrast.text, "原句不是表面，而是核心。");
assert.match(newContrast.notes[0], /仍含對比句/);

const adjacentTargets = sentenceRepairTargets("第一段不是員工問題。是備援設計沒有完成。第二段不是忙亂，而是分工不清。", "i8");
assert.ok(adjacentTargets.some((target) => target.original === "第二段不是忙亂，而是分工不清。"), "相鄰句對比要點名實際存在的句子");

console.log("sentence-repair tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
