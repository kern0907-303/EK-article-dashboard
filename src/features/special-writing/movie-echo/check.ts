import { brandSubjectHits, fictionAsRealClient, runQualityGate, type GateIssue } from "@/lib/quality-gate";
import { checkText } from "@/lib/brand-guardrail";
import { checkErickRules } from "@/data/skills/erick-corrections";
import { MOVIE_ECHO_MAX_CHARS, MOVIE_ECHO_MIN_CHARS } from "./prompt";
import { D8_FICTION_DISCLAIMER } from "./d8-rules";
import type { MovieCard } from "./movie-cards";

export interface MovieEchoDraft { title: string; body: string; hashtags: readonly string[] }
export interface MovieEchoProblem { item: string; sentence: string; fix: string; source?: "program" | "model"; mustFix?: boolean }
export interface MovieEchoProgramResult {
  bodyLength: number;
  problems: MovieEchoProblem[];
  mustFixProblems: MovieEchoProblem[];
  referenceProblems: MovieEchoProblem[];
  hardHits: string[];
  severity: "pass" | "minor" | "major";
  firstThreeContainMovie: boolean;
  objectInFirstHalf: boolean;
  objectInLastThree: boolean;
}
export interface MovieEchoAuditResult {
  complete: boolean;
  problems: MovieEchoProblem[];
  dailyPerson: string;
  movieFacts: Array<{ sentence: string; cardEvidence: string }>;
  error?: string;
}
export interface MovieEchoVersion {
  draft: MovieEchoDraft;
  program: MovieEchoProgramResult;
  audit: MovieEchoAuditResult;
  problems: MovieEchoProblem[];
}

const COMPARISONS = /(?:不是[^。！？\n]{0,80}[，,]\s*(?:而是|是)|不只[^。！？\n]{0,80}[，,]\s*更)/u;
const FORBIDDEN_PROMISES = /療效|治癒|保證|保證改善|絕對有效|打折|優惠|折扣/gu;
const MONEY_DATE_URL = /(?:https?:\/\/[^\s，。！？、；;）)】」』]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s，。！？、；;）)】」』]+)?|(?:NT\$|＄|\$)\s*[\d,]+|\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日|\d+(?:\.\d+)?(?:堂|分鐘|秒|元|%|％))/giu;

function problem(item: string, sentence: string, fix: string, source: "program" | "model" = "program", mustFix = false): MovieEchoProblem {
  return { item, sentence, fix, source, mustFix };
}

export function mustFixProblems(items: readonly MovieEchoProblem[]): MovieEchoProblem[] {
  return items.filter((item) => item.mustFix === true);
}

export function referenceProblems(items: readonly MovieEchoProblem[]): MovieEchoProblem[] {
  return items.filter((item) => item.mustFix !== true);
}

function extractJson(raw: string): unknown | null {
  const value = String(raw || "").trim();
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(value.slice(start, end + 1)); } catch { return null; }
}

export function parseMovieEchoDraft(raw: string): { draft: MovieEchoDraft | null; error?: string } {
  const parsed = extractJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { draft: null, error: "模型回覆不是完整 JSON" };
  const value = parsed as Record<string, unknown>;
  const title = String(value.title || "").trim();
  const body = String(value.body || "").trim();
  const hashtags = Array.isArray(value.hashtags) ? value.hashtags.map((tag) => String(tag || "").trim().replace(/^#/u, "")).filter(Boolean) : [];
  if (title.length < 10 || title.length > 25 || /[【】]/u.test(title)) return { draft: null, error: "標題必須是 10 到 25 字的畫面句，不能有【】" };
  if (!body) return { draft: null, error: "JSON 缺少正文" };
  if (hashtags.length < 3 || hashtags.length > 5 || hashtags.some((tag) => !/^[\p{Script=Han}]{2,12}$/u.test(tag))) return { draft: null, error: "hashtags 必須是 3 到 5 個中文詞" };
  return { draft: { title, body, hashtags } };
}

export function movieEchoDraftToText(draft: MovieEchoDraft, withDisclaimer = true): string {
  const parts = [draft.title.trim(), draft.body.trim(), draft.hashtags.map((tag) => `#${tag.replace(/^#/u, "")}`).join(" ")];
  if (withDisclaimer) parts.push(D8_FICTION_DISCLAIMER);
  return parts.join("\n\n");
}

export function movieEchoTextToDraft(text: string): MovieEchoDraft {
  const lines = String(text || "").split(/\r?\n/u);
  const nonEmpty = lines.map((line) => line.trim()).filter(Boolean);
  const withoutDisclaimer = nonEmpty.at(-1) === D8_FICTION_DISCLAIMER ? nonEmpty.slice(0, -1) : nonEmpty;
  const title = withoutDisclaimer.shift() || "";
  const tagLine = withoutDisclaimer.at(-1) || "";
  const hashtags = tagLine.split(/\s+/u).filter((tag) => /^#/u.test(tag)).map((tag) => tag.replace(/^#+/u, "")).filter(Boolean);
  if (hashtags.length) withoutDisclaimer.pop();
  return { title, body: withoutDisclaimer.join("\n\n"), hashtags };
}

function sentenceList(text: string): string[] {
  return String(text || "").split(/(?<=[。！？!?])/u).map((item) => item.trim()).filter(Boolean);
}

function objectMarkers(movie: MovieCard): string[] {
  const base = movie.object.replace(/(?:那|這)(?:個|片|道|張|顆|碗|座|面|本|台|間|條|扇)/gu, "");
  const parts = movie.object.split(/的|那(?:個|片|道|張|顆|碗|座|面|本|台|間|條|扇)/u).filter((value) => value.length >= 2);
  return [...new Set([movie.object, base, ...parts].filter((value) => value.length >= 2))];
}

function cardEvidenceText(movie: MovieCard): string {
  return [movie.title, movie.englishTitle, movie.year, movie.plot, movie.object, movie.characterAction, movie.correspondence, movie.boundary].join("\n");
}

export function comparisonSentences(body: string): string[] {
  const hits = sentenceList(body).filter((sentence) => COMPARISONS.test(sentence));
  return hits.length > 2 ? hits : [];
}

function uniqueProblems(items: MovieEchoProblem[]): MovieEchoProblem[] {
  return items.filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
}

export function checkMovieEchoProgramRules(draft: MovieEchoDraft, movie: MovieCard, topic = ""): MovieEchoProgramResult {
  const paragraphs = draft.body.split(/\n\s*\n/u).map((item) => item.trim()).filter(Boolean);
  const sentences = sentenceList(draft.body);
  const firstThree = sentences.slice(0, 3).join("");
  const half = Math.max(1, Math.ceil(paragraphs.length / 2));
  const firstThreeContainMovie = [movie.title, ...movie.roleNames].some((name) => name && firstThree.includes(name));
  const markers = objectMarkers(movie);
  const objectInFirstHalf = markers.some((marker) => paragraphs.slice(0, half).join("").includes(marker));
  const objectInLastThree = markers.some((marker) => paragraphs.slice(-3).join("").includes(marker));
  const problems: MovieEchoProblem[] = [];
  const bodyLength = draft.body.replace(/\s+/gu, "").length;
  if (bodyLength < MOVIE_ECHO_MIN_CHARS || bodyLength > MOVIE_ECHO_MAX_CHARS) problems.push(problem(`正文應為 ${MOVIE_ECHO_MIN_CHARS} 到 ${MOVIE_ECHO_MAX_CHARS} 字，目前 ${bodyLength} 字`, "", "先保留畫面，再自行補足或刪減。"));
  if (!firstThreeContainMovie) problems.push(problem("前三句沒有片名或主角名", firstThree, `建議在開頭帶出「${movie.title}」或資料卡角色名。`));
  if (!objectInFirstHalf) problems.push(problem(`前半段沒有關鍵物件「${movie.object}」`, "", "建議讓物件在前半段登場。"));
  if (!objectInLastThree) problems.push(problem(`最後三段沒有回到關鍵物件「${movie.object}」`, "", "建議結尾回到同一個物件。"));

  const guardBrand = String(movie.brands[0] || "").toUpperCase() as "NAS" | "ABL" | "I8";
  const guard = checkText(draft.body, guardBrand);
  for (const hit of guard.blockingHits) problems.push(problem(`品牌紅線：${hit.word}`, hit.sentence, "改成品牌允許的說法。", "program", true));
  for (const hit of brandSubjectHits(draft.body, String(movie.brands[0] || "").toUpperCase())) problems.push(problem("品牌名稱當主詞", hit.snippet, "把品牌名拿掉，改用「我」來說，例如：我陪老闆聊事情，也常常從這裡聊起。", "program", true));
  for (const hit of fictionAsRealClient(draft.body)) problems.push(problem("虛構人物被寫成真實客戶", hit, "改成虛構情境，不要寫成真實見證。", "program", true));
  for (const hit of checkErickRules(draft.body, String(movie.brands[0] || "").toLowerCase()).hits) {
    problems.push(problem(`Erick 規則 ${hit.id}`, hit.sentence, "改成符合品牌規則的生活化說法。", "program", hit.level === "major"));
  }
  for (const sentence of comparisonSentences(draft.body)) problems.push(problem("對比句超過兩句時才需要處理", sentence, "可改成直接肯定句，這是參考項目。"));
  if (/[—–─―]|--/u.test(draft.body)) problems.push(problem("正文含破折號", draft.body.match(/[—–─―]|--/u)?.[0] || "", "改用逗號或句號。", "program", true));
  if (/^\s*#{1,6}\s|\*\*[^*]+\*\*|`{3}/mu.test(draft.body)) problems.push(problem("正文含 Markdown", draft.body.match(/^\s*#{1,6}\s.*$|\*\*[^*]+\*\*|`{3}/mu)?.[0] || "", "改成純文字。", "program", true));
  const promise = draft.body.match(FORBIDDEN_PROMISES);
  if (promise) problems.push(problem("含療效、保證或促銷承諾", promise[0], "刪除承諾，停在可觀察的行動。", "program", true));
  const normalizeToken = (value: string) => value.toLocaleLowerCase().replace(/[，。！？、；;）)】」』]+$/gu, "");
  const topicTokens = new Set((topic.match(MONEY_DATE_URL) || []).map(normalizeToken));
  for (const token of draft.body.match(MONEY_DATE_URL) || []) if (!topicTokens.has(normalizeToken(token))) problems.push(problem("出現題目沒有提供的價格、日期、堂數或網址", token, "這是提醒項目，請自行確認是否保留。"));

  const gate: GateIssue[] = runQualityGate(movieEchoDraftToText(draft, false), { platform: "facebook", brandId: guardBrand });
  for (const gateIssue of gate.filter((item) => item.level === "block")) problems.push(problem(gateIssue.code, gateIssue.message, "依發布前關卡修正。", "program", true));
  const unique = uniqueProblems(problems);
  const mustFix = mustFixProblems(unique);
  const references = referenceProblems(unique);
  return {
    bodyLength,
    problems: unique,
    mustFixProblems: mustFix,
    referenceProblems: references,
    hardHits: mustFix.map((item) => item.item),
    severity: mustFix.length ? "major" : references.length ? "minor" : "pass",
    firstThreeContainMovie,
    objectInFirstHalf,
    objectInLastThree,
  };
}

export function parseMovieEchoAudit(raw: string, draft: MovieEchoDraft, movie: MovieCard): MovieEchoAuditResult {
  const parsed = extractJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "模型回覆不是完整 JSON" };
  const value = parsed as { movie_facts?: unknown };
  if (!Array.isArray(value.movie_facts)) return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "JSON 缺少 movie_facts" };
  const problems: MovieEchoProblem[] = [];
  const cardText = cardEvidenceText(movie);
  const movieFacts = value.movie_facts.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const sentence = String(row.sentence || "").trim();
    const cardEvidence = String(row.card_evidence || "").trim();
    if (!sentence) return [];
    if (!draft.body.includes(sentence)) problems.push(problem("模型列出的電影句子不在正文", sentence, "重新核對正文。", "model", false));
    if (!cardEvidence || !cardText.includes(cardEvidence)) problems.push(problem("電影情節超出資料卡", sentence, "刪除卡片沒有支持的地點、物品、事件或對白。", "model", true));
    return [{ sentence, cardEvidence }];
  });
  if (!movieFacts.length) problems.push(problem("模型沒有列出電影情節核對", "", "逐句列出正文中的電影情節與資料卡原文。", "model", true));
  return { complete: true, problems: uniqueProblems(problems), dailyPerson: "", movieFacts };
}

export interface MovieEchoFix { original: string; replacement: string }

export function applyMovieEchoFixes(draft: MovieEchoDraft, fixes: MovieEchoFix[]): { draft: MovieEchoDraft; changed: MovieEchoFix[]; skipped: Array<{ original: string; reason: string }> } {
  let body = draft.body;
  const changed: MovieEchoFix[] = [];
  const skipped: Array<{ original: string; reason: string }> = [];
  for (const fix of fixes) {
    const occurrences = body.split(fix.original).length - 1;
    if (occurrences !== 1) {
      skipped.push({ original: fix.original, reason: occurrences === 0 ? "正文找不到原句" : "原句出現不只一次" });
      continue;
    }
    body = body.replace(fix.original, () => fix.replacement);
    changed.push(fix);
  }
  return { draft: { ...draft, body }, changed, skipped };
}

export function parseMovieEchoFixes(raw: string): { fixes: MovieEchoFix[] | null; error?: string } {
  const parsed = extractJson(raw);
  const rows = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { fixes?: unknown }).fixes : null;
  if (!Array.isArray(rows)) return { fixes: null, error: "模型回覆不是 fixes JSON" };
  const fixes = rows.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const original = String(row.original || "");
    const replacement = String(row.replacement || "");
    return original && replacement ? [{ original, replacement }] : [];
  });
  return { fixes };
}

export function mergeMovieEchoProblems(program: MovieEchoProgramResult, audit: MovieEchoAuditResult): MovieEchoProblem[] {
  return uniqueProblems([...program.problems, ...(audit.complete ? audit.problems : [])]);
}

export function pickBestMovieEchoVersion(versions: MovieEchoVersion[]): MovieEchoVersion & { index: number } {
  const first = versions[0] || { draft: { title: "", body: "", hashtags: [] }, program: { bodyLength: 0, problems: [], mustFixProblems: [], referenceProblems: [], hardHits: [], severity: "major" as const, firstThreeContainMovie: false, objectInFirstHalf: false, objectInLastThree: false }, audit: { complete: false, problems: [], dailyPerson: "", movieFacts: [] }, problems: [] };
  return versions.reduce<MovieEchoVersion & { index: number }>((best, current, index) => current.problems.filter((item) => item.mustFix).length <= best.problems.filter((item) => item.mustFix).length ? { ...current, index } : best, { ...first, index: 0 });
}

export function friendlyMovieEchoProblem(item: string): string {
  if (/E3-opener|很多人|大多數人|泛稱/u.test(item)) return "這一段的開頭太像泛泛而談";
  if (/E1-stuck|卡/u.test(item)) return "不要用這個詞描述讀者的處境";
  if (/brand_voice|品牌名稱當主詞/u.test(item)) return "品牌名稱不要代替作者說話";
  if (/daily_person|日常人物/u.test(item)) return "需要一位電影以外、有名字的人，先寫一個具體動作";
  return item.replace(/^Erick 規則\s*/u, "寫法規則：");
}
