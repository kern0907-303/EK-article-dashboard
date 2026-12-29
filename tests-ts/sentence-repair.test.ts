import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hasSentenceRepairCandidates } from "../src/lib/auto-generate";
import { repairNamedSentences, sentenceRepairTargets, type SentenceRepairModelInput } from "../src/lib/sentence-repair";
import { findComparisonPhraseSentences } from "../src/data/skills/threads-method";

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

// 有 F1 等其他硬問題時，三類逐句修正仍應啟動；其他問題留給原本流程處理。
assert.equal(hasSentenceRepairCandidates(["F1 程式事實檢查：需要人工核對", "全篇最多一次對比句 實際計數：3 次"]), true);
const mixed = [
  "自然標題",
  "",
  "不是第一個版本，而是第二個版本。",
  "",
  "不是第三個版本，而是第四個版本。",
  "",
  "不是第五個版本，而是第六個版本。",
].join("\n");
const mixedTargets = sentenceRepairTargets(mixed, "i8");
const mixedResult = await repairNamedSentences(mixed, mixedTargets, {
  model: async (input) => ({ replacement: input.target.category === "comparison" ? "這是改好的直述句。" : input.target.original, provider: "openai" as const }),
});
assert.equal(findComparisonPhraseSentences(mixed).length, 3);
assert.ok(findComparisonPhraseSentences(mixedResult.text).length <= 1, "有其他問題時，三句對比仍應修到只剩一處");

// 第一次替換不合格時，第二次要帶著上一版與原因重試，並採用第二次直述句。
let retryCalls = 0;
let retryInput: SentenceRepairModelInput | null = null;
const retryResult = await repairNamedSentences("自然標題\n\n不是原句，而是原句。", [
  { original: "不是原句，而是原句。", category: "comparison" },
], {
  model: async (input) => {
    retryCalls += 1;
    if (retryCalls === 2) retryInput = input;
    return retryCalls === 1
      ? { replacement: "這句不是舊說法，而是新說法。", provider: "openai" as const }
      : { replacement: "真正要處理的是新說法。", provider: "openai" as const };
  },
});
assert.equal(retryCalls, 2);
const retrySnapshot = retryInput as SentenceRepairModelInput | null;
assert.ok(retrySnapshot);
assert.ok(retrySnapshot.previousVersion?.includes("這句不是舊說法"));
assert.ok(retrySnapshot.retryReason?.includes("對比句"));
assert.match(retryResult.text, /真正要處理的是新說法/u);
assert.equal(retryResult.skipped, 0);

// 故事稿逐句修正：語意／通順檢查不過時同一句重試，兩次都不過就保留原句並記成語意失敗。
let semanticCalls = 0;
const semanticRetry = await repairNamedSentences("原句不是舊說法，而是新說法。", [
  { original: "原句不是舊說法，而是新說法。", category: "comparison" },
], {
  model: async (input) => ({ replacement: semanticCalls++ === 0 ? "這些都屬於偶然。" : "真正要處理的是新說法。", provider: "openai" as const }),
  semanticCheck: async ({ replacement }) => replacement === "真正要處理的是新說法。" ? { ok: true } : { ok: false, reason: "意思變了" },
});
assert.equal(semanticCalls, 2);
assert.equal(semanticRetry.text, "真正要處理的是新說法。", "第二次語意通過才採用");
assert.equal(semanticRetry.semanticFailures.length, 0);

const semanticFail = await repairNamedSentences("原句不是舊說法，而是新說法。", [
  { original: "原句不是舊說法，而是新說法。", category: "comparison" },
], {
  model: async () => ({ replacement: "這些都屬於偶然。", provider: "openai" as const }),
  semanticCheck: async () => ({ ok: false, reason: "意思變了" }),
});
assert.equal(semanticFail.text, "原句不是舊說法，而是新說法。", "語意兩次不過不能帶著壞句子交出");
assert.equal(semanticFail.semanticFailures.length, 1);

let d8Prompt = "";
await repairNamedSentences("自然標題\n\n原句不是舊說法，而是新說法。", [
  { original: "原句不是舊說法，而是新說法。", category: "comparison" },
], {
  d8: true,
  model: async (input) => { d8Prompt = input.prompt; return { replacement: input.target.original, provider: "openai" as const }; },
});
assert.ok(!d8Prompt.includes("根源在 B"), "D8 逐句修正提示不可帶固定『根源在 B』範例");

const ablMeaningChanged = await repairNamedSentences("自然標題\n\n收入不是偶然，還有一個原因。", [
  { original: "收入不是偶然，還有一個原因。", category: "comparison" },
], {
  model: async () => ({ replacement: "這些都屬於偶然。", provider: "openai" as const }),
  semanticCheck: async ({ replacement }) => ({ ok: replacement !== "這些都屬於偶然。", reason: "原意不是偶然" }),
});
assert.equal(ablMeaningChanged.text, "自然標題\n\n收入不是偶然，還有一個原因。", "意思改反時保留原句");
assert.equal(ablMeaningChanged.semanticFailures.length, 1);

console.log("sentence-repair tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
