export const ERICK_RULES_VERSION = "erick-rules-v1";
export const ERICK_OPENERS = ["很多人", "大多數人", "多數人", "最近", "有個人", "有個女生", "有個男生", "在這個時代", "你是否曾經", "我們都知道"] as const;
export const ERICK_BANNED_OPENER = new RegExp("^[\\s「【（(]*(" + ERICK_OPENERS.join("|") + ")", "u");

export interface ErickRuleHit {
  id: "E1-stuck" | "E1-heavy" | "E3-opener" | "B-nas";
  word: string;
  sentence: string;
  level: "major" | "minor";
}

const NAS_NEGATION = /(?:不是|不會|並非|沒有|不等於)[^，,；;：:。！？]*$/u;

export function checkErickRules(text: string, brand: string): { hits: ErickRuleHit[] } {
  const hits: ErickRuleHit[] = [];
  let heavyCount = 0;
  for (const line of text.split(/\r?\n/u)) {
    const sentences = line.match(/[^。！？]+[。！？]*|[。！？]+/gu) || [];
    for (const [index, raw] of sentences.entries()) {
      const sentence = raw;
      const opener = index === 0 && ERICK_BANNED_OPENER.exec(sentence);
      if (opener) hits.push({ id: "E3-opener", word: opener[1], sentence, level: "major" });

      for (const [word] of sentence.matchAll(/卡住|卡著|卡關|卡在|卡點(?!五型)|撐|扛/gu)) {
        if (word !== "撐" && word !== "扛") hits.push({ id: "E1-stuck", word, sentence, level: "major" });
        heavyCount += 1;
        if (heavyCount > 1) hits.push({ id: "E1-heavy", word, sentence, level: "minor" });
      }

      if (brand === "nas") {
        for (const match of sentence.matchAll(/命定|注定|破解命運|你一定會|這個數字就是不好/gu)) {
          const prefix = sentence.slice(0, match.index).split(/但是|可是|然而|不過|而是|但/u).pop() || "";
          hits.push({ id: "B-nas", word: match[0], sentence, level: NAS_NEGATION.test(prefix) ? "minor" : "major" });
        }
      }
    }
  }
  return { hits };
}

export function erickHardIssues(hits: ErickRuleHit[]): string[] {
  return [...new Set(hits.filter(hit => hit.level === "major").map(hit => "erick_rule:" + hit.id))];
}

export function erickRewriteReasons(hits: ErickRuleHit[]): string[] {
  const style = hits.filter(hit => hit.id === "E1-stuck" || hit.id === "E3-opener");
  const nas = hits.filter(hit => hit.id === "B-nas" && hit.level === "major");
  const quotes = (group: ErickRuleHit[]) => [...new Set(group.map(hit => hit.sentence))].join("\n");
  return [
    ...(style.length ? ["不要用卡住、卡關、卡點、卡在描述讀者，改寫成心裡的規則和現實對不上、同一件事一再重演的說法；段落不要用很多人、大多數人等開頭。命中原句：" + quotes(style)] : []),
    ...(nas.length ? ["NAS 請改用可以觀察的情境，移除對命運或數字好壞的斷言。命中原句：" + quotes(nas)] : []),
  ];
}

export function erickMinorTitles(hits: ErickRuleHit[]): string[] {
  return [...new Set(hits.filter(hit => hit.level === "minor").map(hit =>
    hit.id === "B-nas" ? "NAS 否定句用詞「" + hit.word + "」" : "重複用詞「" + hit.word + "」"
  ))];
}

export function erickRuleMetadata(first: ErickRuleHit[], final: ErickRuleHit[]) {
  const compact = (hits: ErickRuleHit[]) => hits.map(({ id, word }) => ({ id, word }));
  return { erick_rules_version: ERICK_RULES_VERSION, erick_rule_hits: { first: compact(first), final: compact(final) } };
}
