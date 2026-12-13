export const ERICK_RULES_VERSION = "erick-rules-v1";
export const ERICK_OPENERS = ["很多人", "大多數人", "多數人", "最近", "有個人", "有個女生", "有個男生", "在這個時代", "你是否曾經", "我們都知道"] as const;
export const ERICK_BANNED_OPENER = new RegExp("^[\\s「【（(]*(" + ERICK_OPENERS.join("|") + ")", "u");
export const E1_CARD_WHITELIST = [
  "信用卡", "打卡", "圖卡", "字卡", "小卡", "寶石卡", "會員卡", "名片卡", "悠遊卡", "提款卡", "健保卡", "集點卡", "塔羅卡", "牌卡", "分數卡",
  "365寶石卡", "六數占卜卡",
  "卡片", "卡牌", "卡號", "卡路里", "卡通", "卡車", "卡拉 OK", "卡其", "卡夫卡", "卡內基", "卡位", "卡點五型",
] as const;

export interface ErickRuleHit {
  id: "E1-stuck" | "E1-heavy" | "E3-opener" | "B-nas";
  word: string;
  sentence: string;
  level: "major" | "minor";
}

const NAS_NEGATION = /(?:不是|不會|並非|沒有|不等於)[^，,；;：:。！？]*$/u;
const OLD_STUCK_SUFFIXES = new Set(["住", "著", "關", "在", "點"]);

function isWhitelistedCard(sentence: string, index: number): boolean {
  return E1_CARD_WHITELIST.some(term => {
    let cardOffset = term.indexOf("卡");
    while (cardOffset >= 0) {
      const start = index - cardOffset;
      if (start >= 0 && sentence.slice(start, start + term.length) === term) return true;
      cardOffset = term.indexOf("卡", cardOffset + 1);
    }
    return false;
  });
}

function cardWord(sentence: string, index: number): string {
  const next = sentence[index + 1] || "";
  const previous = sentence[index - 1] || "";
  if (next === "卡") return "卡卡";
  if (OLD_STUCK_SUFFIXES.has(next)) return "卡" + next;
  if ((next === "越" || !next || /[\s，,。！？；;：:]/u.test(next)) && previous && /[\p{Script=Han}A-Za-z0-9]/u.test(previous)) return previous + "卡";
  return next && !/[\s，,。！？；;：:]/u.test(next) ? "卡" + next : "卡";
}

export function checkErickRules(text: string, brand: string): { hits: ErickRuleHit[] } {
  const hits: ErickRuleHit[] = [];
  let heavyCount = 0;
  for (const line of text.split(/\r?\n/u)) {
    const sentences = line.match(/[^。！？]+[。！？]*|[。！？]+/gu) || [];
    for (const [index, raw] of sentences.entries()) {
      const sentence = raw;
      const opener = index === 0 && ERICK_BANNED_OPENER.exec(sentence);
      if (opener) hits.push({ id: "E3-opener", word: opener[1], sentence, level: "major" });

      for (let cardIndex = 0; cardIndex < sentence.length; cardIndex += 1) {
        if (sentence[cardIndex] !== "卡" || isWhitelistedCard(sentence, cardIndex)) continue;
        const word = cardWord(sentence, cardIndex);
        hits.push({ id: "E1-stuck", word, sentence, level: "major" });
        heavyCount += 1;
        if (heavyCount > 1) hits.push({ id: "E1-heavy", word, sentence, level: "minor" });
        if (sentence[cardIndex + 1] === "卡") cardIndex += 1;
      }
      for (const [word] of sentence.matchAll(/撐|扛/gu)) {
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
  const stuck = hits.filter(hit => hit.id === "E1-stuck");
  const opener = hits.filter(hit => hit.id === "E3-opener");
  const nas = hits.filter(hit => hit.id === "B-nas" && hit.level === "major");
  const quotes = (group: ErickRuleHit[]) => [...new Set(group.map(hit => hit.sentence))].join("\n");
  return [
    ...(stuck.length ? ["不要用『卡』來形容讀者的狀態（卡住、卡一下、很卡、越卡越……都算），改寫成心裡的規則和現實對不上、同一件事一再重演的說法。命中原句：" + quotes(stuck)] : []),
    ...(opener.length ? ["段落不要用很多人、大多數人等開頭。命中原句：" + quotes(opener)] : []),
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
