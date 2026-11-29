// 社群改寫走樣檢查：把長文改寫成 Threads 與 IG 版本時，
// 一、不得加入原文沒有的行動呼籲（私訊我們、Link in Bio、首頁連結、主題標籤之類）；
// 二、不得加入原文沒有的禁用字（卡住、撐、扛、療癒、頻率、改善、保證、示意聲明、跨篇預告……）；
// 三、不得刪掉原文的關鍵段落（關鍵句 ➤ ❝ ❞、收尾那一段、「這幾天留意」那一段）。
//
// 2026-11-27 實例（艾伯林牙齒那篇）：
// IG 改寫加了「歡迎私訊我們，或點擊首頁連結 Link in Bio」與 14 個主題標籤，還加了「硬撐」；
// Threads 改寫把「承擔」換成「撐」，多了「卡住」「扛不動」「撐不住」，刪掉了關鍵句與收尾。
// 純函式，主工作區的改寫（/api/chat 的 adapt）與自動流水線的改寫（deriveVersions）共用。

import { findCtas } from "@/data/skills/recipe-genres";
import { stripDashes, stripMarkdown } from "@/lib/plain-text";

export const THREADS_MAX_CHARS = 480;
export const THREADS_PLATFORM_MAX_CHARS = 500;

export class ThreadsAdaptationLimitError extends Error {
  readonly code = "THREADS_ADAPTATION_LIMIT";
  readonly status = 422;

  constructor(message: string) {
    super(message);
    this.name = "ThreadsAdaptationLimitError";
  }
}

export class ThreadsRequiredPassagesError extends Error {
  readonly code = "THREADS_REQUIRED_PASSAGES_MISSING";
  readonly status = 422;

  constructor(message: string) {
    super(message);
    this.name = "ThreadsRequiredPassagesError";
  }
}

/** 改寫輸出清掉格式符號與破折號，但保留工作標記供既有品管擋下。 */
export function prepareThreadsOutput(input: string): string {
  return stripDashes(stripMarkdown(String(input || ""))).trim();
}

const THREADS_VISUAL_CUE = /(?:請)?(?:看下圖|見下圖|參考下圖|如下圖|看圖表|對照圖表)/u;
const THREADS_PLACEHOLDER = /【[^】]{0,30}(?:需補|待補|待確認|請補|補上|填入|範例|示例|XX)[^】]{0,30}】/iu;
const THREADS_PLACEHOLDER_MARKER = /【[^】]*】/gu;
const THREADS_PLACEHOLDER_MARKER_TEST = /【[^】]*】/u;

/** Threads 不得把視覺佔位符帶到排程；【需補】保留給既有品管明確擋下。 */
export function stripThreadsPlaceholderMarkers(input: string): string {
  const prepared = prepareThreadsOutput(input);
  const cleanMarkers = (text: string) => text.replace(THREADS_PLACEHOLDER_MARKER, (marker) => THREADS_PLACEHOLDER.test(marker) ? marker : "");
  // 文章沒有「看圖提示＋佔位符」時只移除佔位標記，原樣保留原有換行、空格與標點。
  if (!THREADS_VISUAL_CUE.test(prepared) || !THREADS_PLACEHOLDER_MARKER_TEST.test(prepared)) {
    return cleanMarkers(prepared).replace(/\n{3,}/gu, "\n\n").trim();
  }
  // 逐行移除佔位符與純指路句，保留其餘原始分段；非相鄰的「請看下圖」也不能懸空。
  return cleanMarkers(prepared)
    .split("\n")
    .map((line) => line.split(/(?<=[。！？!?；])/u).filter((sentence) => !isThreadsVisualPointerSentence(sentence)).join(""))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/** 母稿清理規則：抽必留句時不把未處理標記當成文章內容。 */
export function prepareThreadsSource(input: string): string {
  return prepareThreadsOutput(stripTrailingHashtags(String(input || ""))).replace(/【[^】]*】/g, "").trim();
}

export interface DriftIssue { kind: "cta" | "word" | "dropped" | "length"; message: string }

/** 手動改寫若遺失逐字必留句，拒絕回傳可被儲存的文案。 */
export function threadsRequiredPassagesFailure(issues: DriftIssue[]): ThreadsRequiredPassagesError | null {
  const missing = issues.filter((issue) => issue.kind === "dropped");
  if (!missing.length) return null;
  return new ThreadsRequiredPassagesError(`Threads 改寫未完整保留必留原句，原文未更新。${missing.map((issue) => issue.message).join("；")}`);
}

/** Threads 重試不得增加 CTA、禁用詞或必留句問題；壓縮重試還必須變短。 */
export function shouldAcceptThreadsRetry(
  currentText: string,
  retryText: string,
  currentIssues: DriftIssue[],
  retryIssues: DriftIssue[],
  mode: "repair" | "compress",
): boolean {
  if (!retryText.trim()) return false;
  const kinds = ["cta", "word", "dropped"] as const;
  const noIntegrityRegression = kinds.every((kind) =>
    retryIssues.filter((issue) => issue.kind === kind).length <= currentIssues.filter((issue) => issue.kind === kind).length,
  );
  if (mode === "compress") return retryText.length < currentText.length && noIntegrityRegression;
  const currentIntegrity = currentIssues.filter((issue) => issue.kind !== "length").length;
  const retryIntegrity = retryIssues.filter((issue) => issue.kind !== "length").length;
  return retryIssues.length === 0
    || (noIntegrityRegression && retryIntegrity < currentIntegrity)
    || (retryText.length < currentText.length && noIntegrityRegression && retryIssues.every((issue) => issue.kind === "length"));
}

/** 原文沒有、改寫卻多出來就算走樣的字 */
export const DRIFT_WORDS = [
  "卡住", "撐", "扛", "療癒", "療效", "治療", "改善", "保證", "頻率", "能量", "靈性", "調頻", "調和",
  "故事情境為示意", "以上為虛構", "下一篇", "下次再聊", "下集",
];

const count = (text: string, word: string): number => String(text || "").split(word).length - 1;

/** 去掉標點、空白、表情符號，只留中英數字，用來比對段落是否保留 */
function normalize(text: string): string {
  return String(text || "").replace(/[^\p{Script=Han}A-Za-z0-9]/gu, "");
}

function bigrams(text: string): Set<string> {
  const t = normalize(text);
  const set = new Set<string>();
  for (let i = 0; i < t.length - 1; i += 1) set.add(t.slice(i, i + 2));
  return set;
}

/** 這一段在改寫裡保留了多少（字詞兩兩一組的重疊比例，0 到 1） */
export function retention(paragraph: string, adapted: string): number {
  const source = bigrams(paragraph);
  if (!source.size) return 1;
  const target = bigrams(adapted);
  let hit = 0;
  for (const gram of source) if (target.has(gram)) hit += 1;
  return hit / source.size;
}

const paragraphsOf = (text: string): string[] => String(text || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

/** 原文的關鍵段落：關鍵句（➤ ❝ ❞）、「這幾天留意」那一段、最後一段 */
/** 只有連結指路或主題標籤的段落（流水線在 FB 母稿最後加的「連結在留言區第一則」與標籤）不算內容段落 */
export function isPointerParagraph(paragraph: string): boolean {
  const lines = String(paragraph || "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((line) => /#[^\s#]+/.test(line) || findCtas(line).length > 0
    // 出處註記（「文中引用的觀點，出自某某所著《》」）
    || /^(?:文中|本文)?(?:引用的?(?:觀點|內容|說法)?|參考)[^。]{0,10}出自|^出處[：:]/.test(line)
    // 關鍵字列：三個以上用空白隔開的短詞，沒有句讀（SEO 在母稿最後加的）
    || (!/[，。！？、]/.test(line) && line.split(/\s+/).filter(Boolean).length >= 3 && line.split(/\s+/).every((w) => w.length <= 8)));
}

export function keyParagraphs(original: string): string[] {
  const paras = paragraphsOf(original).filter((p) => normalize(p).length >= 6 && !isPointerParagraph(p));
  const keys = new Set<string>();
  for (const p of paras) {
    if (/❝|➤/.test(p)) keys.add(p);
    if (/這幾天(?:留意|試|觀察|看看|注意)/.test(p)) keys.add(p);
  }
  if (paras.length > 1) keys.add(paras[paras.length - 1]);
  return [...keys];
}

function sentencesOf(text: string): string[] {
  const urls: string[] = [];
  const protectedText = String(text || "").replace(/https?:\/\/[^\s。！？；）】」』”’]+/gu, (url) => {
    const marker = `EKURLTOKEN${urls.length}END`;
    urls.push(url);
    return marker;
  });
  return (protectedText.match(/[^。！？!?；\n]+(?:[。！？!?；]+[」』”’"）】]*)?/gu) || [])
    .map((sentence) => sentence.replace(/EKURLTOKEN(\d+)END/gu, (_match, index: string) => urls[Number(index)] || "").trim())
    .filter(Boolean);
}

const isCitationAttribution = (sentence: string): boolean => /^文中引用的觀點，出自/u.test(sentence.trim());
const isThreadsVisualPointerSentence = (sentence: string): boolean => {
  if (!THREADS_VISUAL_CUE.test(sentence)) return false;
  // 【需補】類標記必須保留交由既有品管攔截，不可被當成純看圖指路一起刪除。
  if (THREADS_PLACEHOLDER.test(sentence)) return false;
  const withoutCueOrMarker = sentence
    .replace(THREADS_VISUAL_CUE, "")
    .replace(/【[^】]*】/gu, "")
    .replace(/[\s：:，,。！？!?；;、]/gu, "");
  return /^(?:數據|圖表|圖片|示意圖|內容|資料|結果|如上|如下|所示)?$/u.test(withoutCueOrMarker);
};
export const stripTrailingHashtags = (text: string): string => {
  const value = String(text || "").trim();
  const originalLines = value.split("\n");
  const tagLine = /^[\t ]*(?:#[\p{L}\p{N}_]+(?:[\t ]+#[\p{L}\p{N}_]+)*)[\t ]*$/u;
  let end = originalLines.length;
  while (end > 0 && tagLine.test(originalLines[end - 1])) end -= 1;
  let beforeTags = originalLines.slice(0, end).join("\n").trim();
  const inlineTags = beforeTags.match(/(?:\s*#[\p{L}\p{N}_]+)+\s*$/u)?.[0];
  if (inlineTags) beforeTags = beforeTags.slice(0, beforeTags.length - inlineTags.length).trim();
  if (beforeTags === value) return value;
  // FB 母稿常以「生命數字 #標籤」作為標籤列標題；短標題本身不是收尾句。
  const lines = beforeTags.split("\n");
  const lastLine = lines[lines.length - 1].trim();
  if (/^(?:生命數字|主題標籤|標籤)$/u.test(lastLine)) lines.pop();
  return lines.join("\n").trim();
};
const isThreadsPointerSentence = (sentence: string): boolean => {
  const text = stripTrailingHashtags(sentence);
  if (!text || isCitationAttribution(text)) return true;
  if (/^#[\p{L}\p{N}_\s]+$/u.test(text)) return true;
  if (isThreadsVisualPointerSentence(text)) return true;
  // 外部網址本身是指路內容，不可成為 Threads 必留收尾句；句子切分會保護網址內的標點。
  if (/https?:\/\//iu.test(text)) return true;
  // 排除留言區第一則的純指路句，即使前面有「想看完整版」等引導；逐句判斷可保留同段收尾。
  const targetBeforeDestination = /(?:連結|資訊|網址|完整版|完整內容|詳情).{0,20}(?:放在|放到|在|見於|查看|點擊)?(?:留言區|留言)(?:的)?第一則(?:留言)?/u;
  const destinationBeforeTarget = /(?:留言區|留言)(?:的)?第一則(?:留言)?.{0,20}(?:連結|資訊|網址|完整版|完整內容|詳情)/u;
  return targetBeforeDestination.test(text) || destinationBeforeTarget.test(text);
};

const threadsContentSentences = (paragraph: string): string[] =>
  sentencesOf(stripTrailingHashtags(paragraph)).filter((sentence) => !isThreadsPointerSentence(sentence));

/** 把可忽略的換行與空白差異正規化，其他文字及標點仍逐字比較。 */
export function hasExactThreadsPassage(adapted: string, passage: string): boolean {
  const normalizeWhitespace = (text: string) => String(text || "").replace(/\s+/gu, "");
  return normalizeWhitespace(adapted).includes(normalizeWhitespace(passage));
}

/** Threads 只要求 FB 母稿的開場段、生活行動句與收尾句原句保留。 */
export function threadsRequiredPassages(original: string): string[] {
  const sourceParagraphs = paragraphsOf(original);
  const paragraphSentences = sourceParagraphs.map(threadsContentSentences);
  const contentIndex = paragraphSentences.findIndex((sentences) => sentences.length > 0);
  // 開場段逐字保留內容句；引用出處、連結指路與標籤即使同段也不納入必留清單。
  const openingText = contentIndex >= 0 ? stripTrailingHashtags(sourceParagraphs[contentIndex]) : "";
  const allOpeningSentences = sentencesOf(openingText);
  const opening = contentIndex < 0
    ? []
    : allOpeningSentences.length === paragraphSentences[contentIndex].length
      ? [openingText]
      : paragraphSentences[contentIndex];
  const paragraphs = paragraphSentences.filter((sentences) => sentences.length > 0);
  const sentences = paragraphs.flat();
  const allSourceSentences = sourceParagraphs.flatMap((paragraph) => sentencesOf(stripTrailingHashtags(paragraph)));
  const action = allSourceSentences.find((sentence) => /這幾天(?:留意|試|觀察|看看|注意)/u.test(sentence));
  const closing = [...sentences].reverse().find((sentence) => sentence && !isThreadsPointerSentence(sentence));
  return [...new Set([...opening, action, closing].filter((passage): passage is string => Boolean(passage)))];
}

/** 必留段落可忽略空白差異；以非階乘的保守方式估算必留文字長度下界。 */
export function threadsRequiredMinimumLength(requiredPassages: string[]): number {
  const passages = [...new Set(requiredPassages.map((passage) => passage.replace(/\s+/gu, "")).filter(Boolean))];
  const required = passages.filter((passage, index) => !passages.some((other, otherIndex) => otherIndex !== index && other.includes(passage)));
  if (!required.length) return 0;

  const overlapLength = (left: string, right: string): number => {
    const max = Math.min(left.length, right.length);
    for (let size = max; size > 0; size -= 1) {
      if (left.endsWith(right.slice(0, size))) return size;
    }
    return 0;
  };
  const totalLength = required.reduce((sum, passage) => sum + passage.length, 0);
  let overlapAllowance = 0;
  // 任兩句只可能透過一段後綴／前綴重疊；把每一對可重疊量都扣掉，形成不會高估的安全下界。
  // 不窮舉句子排列，避免較長開場在呼叫模型前造成階乘級卡頓。
  for (let left = 0; left < required.length; left += 1) {
    for (let right = left + 1; right < required.length; right += 1) {
      overlapAllowance += Math.max(overlapLength(required[left], required[right]), overlapLength(required[right], required[left]));
    }
  }
  return Math.max(Math.max(...required.map((passage) => passage.length)), totalLength - overlapAllowance);
}

/** 共用 Threads 必留提示，確保兩條改寫路徑傳入同一份清單與相同限制。 */
export function threadsKeepPrompt(requiredPassages: string[], outputField: "threads" | "social_copy" = "threads"): string {
  return [
    `【Threads 必留原句，不是原文的一部分】只產生一則 Threads 貼文，全文不得超過 ${THREADS_MAX_CHARS} 字。以下句子必須原句照放，不可改字、拆句或合併改寫；只濃縮中間段落，超過上限時繼續縮短中間內容，不能截掉結尾。必留原句優先於其他格式提醒，其他段落才套用格式限制。`,
    ...requiredPassages.map((passage, index) => `${index + 1}. ${passage.replace(/\n/g, "\n   ")}`),
    `不得輸出超過 ${THREADS_MAX_CHARS} 字。若全部必留句本身已無法同時符合上限，${outputField} 請回傳空字串，交由系統停止排程；不可改寫或截斷必留句。`,
  ].join("\n");
}

/** 關鍵段落保留門檻：重疊比例低於這個值就當作被刪掉或改掉了 */
export const KEY_RETENTION_MIN = 0.5;
/** IG 沒有字數壓力，整體段落至少要保留這個比例 */
export const IG_COVERAGE_MIN = 0.7;

export function checkSocialDrift(
  original: string,
  adapted: string,
  platform: "threads" | "instagram",
  options: { policySource?: string } = {},
): DriftIssue[] {
  const requiredSource = String(original || "");
  const source = String(options.policySource ?? requiredSource);
  const out = String(adapted || "");
  const issues: DriftIssue[] = [];

  // 一、行動呼籲：原文完全沒有行動呼籲時，改寫一個都不能加；原文有的話，改寫保留同類的不算走樣
  // 唯一允許的換法：原文是「連結放留言區」，IG 連結不能點，改成「留言關鍵字，我私訊給你」（同一個指路，換平台說法）
  const sourceCtas = new Set(findCtas(source));
  if (sourceCtas.has("留言區連結")) sourceCtas.add("私訊");
  const addedCtas = findCtas(out).filter((label) => !sourceCtas.has(label));
  if (addedCtas.length) issues.push({ kind: "cta", message: `加了原文沒有的行動呼籲：${addedCtas.join("、")}` });
  const tags = out.match(/#[^\s#]+/g) || [];
  const sourceTags = source.match(/#[^\s#]+/g) || [];
  if (tags.length > sourceTags.length) issues.push({ kind: "cta", message: `加了原文沒有的主題標籤 ${tags.length - sourceTags.length} 個（例如 ${tags.slice(0, 3).join(" ")}）` });

  // 二、禁用字：改寫比原文多出來
  const added = DRIFT_WORDS.filter((word) => count(out, word) > count(source, word)).map((word) => `「${word}」`);
  if (added.length) issues.push({ kind: "word", message: `加了原文沒有的字：${added.join("、")}` });

  // 三、Threads 逐字核對三段；IG 的段落比率規則維持原樣。
  if (platform === "threads") {
    // 比對時略過輸出裡的工作標記，但不改動 out；發布品管仍會看到並擋下【需補】。
    const comparableOutput = prepareThreadsSource(out);
    const dropped = threadsRequiredPassages(requiredSource).filter((passage) => !hasExactThreadsPassage(comparableOutput, passage));
    if (dropped.length) issues.push({ kind: "dropped", message: `Threads 必留原句未完整保留：${dropped.map((passage) => `「${passage.replace(/\s+/g, " ").slice(0, 80)}」`).join("、")}` });
    if (out.length > THREADS_MAX_CHARS) {
      issues.push({ kind: "length", message: `Threads 超過 ${THREADS_MAX_CHARS} 字上限，目前 ${out.length} 字；只縮短中間段落，不可刪改必留原句。` });
    }
  } else {
    const LOOK_AGAIN = /這幾天(?:留意|試|觀察|看看|注意)/;
    const dropped = keyParagraphs(source).filter((p) => (LOOK_AGAIN.test(p) ? !LOOK_AGAIN.test(out) : retention(p, out) < KEY_RETENTION_MIN));
    if (dropped.length) issues.push({ kind: "dropped", message: `刪掉或改掉了原文的關鍵段落：${dropped.map((p) => `「${p.replace(/\s+/g, " ").slice(0, 30)}」（保留 ${Math.round(retention(p, out) * 100)}%）`).join("、")}` });
  }
  if (platform === "instagram") {
    const paras = paragraphsOf(source).filter((p) => normalize(p).length >= 10 && !isPointerParagraph(p));
    if (paras.length >= 3) {
      const kept = paras.filter((p) => retention(p, out) >= KEY_RETENTION_MIN).length;
      const ratio = kept / paras.length;
      if (ratio < IG_COVERAGE_MIN) issues.push({ kind: "dropped", message: `IG 沒有字數壓力，卻只保留了原文 ${kept}/${paras.length} 段，請保留原文的段落與故事` });
    }
  }
  return issues;
}

/** 給模型的修改要求：把走樣的地方講清楚，重寫一次 */
export function driftFeedback(issues: DriftIssue[], platform?: "threads" | "instagram", requiredPassages: string[] = [], outputField: "threads" | "social_copy" = "threads"): string {
  if (!issues.length) return "";
  if (platform === "threads") {
    return [
      `【修改要求，不是原文】Threads 必須完整保留下列原句，不可改字、合併或改寫；只濃縮中間段落，超過 ${THREADS_MAX_CHARS} 字時繼續縮短中間內容，不可截掉結尾。不得輸出超過上限；若必留句本身已無法符合上限，${outputField} 請回傳空字串，交由系統停止排程。必留原句優先於其他格式提醒，其他段落才套用格式限制。`,
      "【必留原句】",
      ...requiredPassages.map((passage, index) => `原句 ${index + 1}：${passage.replace(/\n/g, "\n   ")}`),
      "【本輪檢查問題】",
      ...issues.map((issue) => `問題：${issue.message}`),
      "原文沒有的行動呼籲、主題標籤、詞彙都不要加。",
    ].join("\n");
  }
  return [
    "【修改要求，不是原文】上一版和原文走樣了，請照原文重寫：",
    ...issues.map((issue, i) => `${i + 1}. ${issue.message}`),
    "原文沒有的行動呼籲、主題標籤、詞彙都不要加；原文的關鍵句與收尾要保留原意與原本的用字。",
  ].join("\n");
}

/**
 * 只移除 Threads 必留原句以外的中段段落來縮短內容。
 * 必留句本身仍超限時原樣回傳，交由長度檢查拒絕，不得截斷開場或收尾。
 */
export function fitKeepingKeys(text: string, max: number, keys: string[]): string {
  const clean = String(text || "").trim();
  if (clean.length <= max) return clean;
  const paras = clean.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const normalizeWhitespace = (value: string) => value.replace(/\s+/gu, "");
  const required = keys.map(normalizeWhitespace).filter(Boolean);
  const keyParagraphs = new Set<number>();
  // 模型可以把一句必留內容拆成多段；只有連續段落合起來確實含有完整原句時，才保留這組段落。
  for (const passage of required) {
    for (let start = 0; start < paras.length; start += 1) {
      let combined = "";
      const firstParagraph = normalizeWhitespace(paras[start]);
      for (let end = start; end < paras.length; end += 1) {
        combined += normalizeWhitespace(paras[end]);
        const passageStart = combined.indexOf(passage);
        // 不可因「留意」這類片語碰巧出現在必留句前，就把該中段誤標成必留段。
        if (passageStart >= 0 && passageStart < firstParagraph.length) {
          for (let index = start; index <= end; index += 1) keyParagraphs.add(index);
          break;
        }
        let canContinue = false;
        for (let size = Math.min(combined.length, passage.length); size > 0; size -= 1) {
          if (passage.startsWith(combined.slice(-size))) { canContinue = true; break; }
        }
        if (!canContinue) break;
      }
    }
  }
  const kept = [...paras];
  for (let i = kept.length - 1; i >= 1 && kept.join("\n\n").length > max; i -= 1) {
    if (!keyParagraphs.has(i)) kept.splice(i, 1);
  }
  return kept.join("\n\n");
}
