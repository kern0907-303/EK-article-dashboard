import { brandSubjectHits, fictionAsRealClient, runQualityGate, type GateIssue } from "@/lib/quality-gate";
import { checkText } from "@/lib/brand-guardrail";
import { checkErickRules } from "@/data/skills/erick-corrections";
import { MOVIE_ECHO_MAX_CHARS, MOVIE_ECHO_MIN_CHARS } from "./prompt";
import { D8_FICTION_DISCLAIMER } from "./d8-rules";
import type { MovieCard } from "./movie-cards";

export interface MovieEchoDraft { title: string; body: string; hashtags: readonly string[] }
export interface MovieEchoProblem { item: string; sentence: string; fix: string; source?: "program" | "model" }
export interface MovieEchoProgramResult {
  bodyLength: number;
  problems: MovieEchoProblem[];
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

function problem(item: string, sentence: string, fix: string, source: "program" | "model" = "program"): MovieEchoProblem {
  return { item, sentence, fix, source };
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
  return sentenceList(body).filter((sentence) => COMPARISONS.test(sentence));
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
  if (bodyLength < MOVIE_ECHO_MIN_CHARS || bodyLength > MOVIE_ECHO_MAX_CHARS) problems.push(problem(`正文應為 ${MOVIE_ECHO_MIN_CHARS} 到 ${MOVIE_ECHO_MAX_CHARS} 字，目前 ${bodyLength} 字`, "", "補足或刪除段落，維持故事骨架。"));
  if (firstThreeContainMovie === false) problems.push(problem("前三句沒有片名或主角名", firstThree, `在開頭動作中寫出「${movie.title}」或資料卡角色名。`));
  if (!objectInFirstHalf) problems.push(problem(`前半段沒有關鍵物件「${movie.object}」`, "", "讓物件在前半段登場。"));
  if (!objectInLastThree) problems.push(problem(`最後三段沒有回到關鍵物件「${movie.object}」`, "", "結尾回到同一個物件並提出具體問題。"));
  if (draft.hashtags.length < 3 || draft.hashtags.length > 5) problems.push(problem("主題標籤應為 3 到 5 個中文詞", draft.hashtags.join(" "), "只保留 3 到 5 個中文主題標籤。"));

  const guardBrand = String(movie.brands[0] || "").toUpperCase() as "NAS" | "ABL" | "I8";
  const guard = checkText(draft.body, guardBrand);
  for (const hit of guard.blockingHits) problems.push(problem(`品牌紅線：${hit.word}`, hit.sentence, "改成品牌允許的說法。"));
  for (const hit of brandSubjectHits(draft.body, String(movie.brands[0] || "").toUpperCase())) problems.push(problem("品牌名稱當主詞", hit.snippet, "改成描述服務或讀者行動。"));
  for (const hit of fictionAsRealClient(draft.body)) problems.push(problem("虛構人物被寫成真實客戶", hit, "改成虛構情境，不要寫成真實見證。"));
  for (const hit of checkErickRules(draft.body, String(movie.brands[0] || "").toLowerCase()).hits.filter((item) => item.level === "major")) problems.push(problem(`Erick 規則 ${hit.id}`, hit.sentence, "改成符合品牌規則的生活化說法。"));
  const comparisons = comparisonSentences(draft.body);
  if (comparisons.length > 2) for (const sentence of comparisons) problems.push(problem("明確對比句超過兩句", sentence, "直接寫肯定句，全文最多保留兩句。"));
  if (/[—–─―]|--/u.test(draft.body)) problems.push(problem("正文含破折號", draft.body.match(/[—–─―]|--/u)?.[0] || "", "改用逗號或句號。"));
  if (/^\s*#{1,6}\s|\*\*[^*]+\*\*|`{3}/mu.test(draft.body)) problems.push(problem("正文含 Markdown", draft.body.match(/^\s*#{1,6}\s.*$|\*\*[^*]+\*\*|`{3}/mu)?.[0] || "", "改成純文字。"));
  const promise = draft.body.match(FORBIDDEN_PROMISES);
  if (promise) problems.push(problem("含療效、保證或促銷承諾", promise[0], "刪除承諾，停在可觀察的行動。"));
  const normalizeToken = (value: string) => value.toLocaleLowerCase().replace(/[，。！？、；;）)】」』]+$/gu, "");
  const topicTokens = new Set((topic.match(MONEY_DATE_URL) || []).map(normalizeToken));
  for (const token of draft.body.match(MONEY_DATE_URL) || []) if (!topicTokens.has(normalizeToken(token))) problems.push(problem("出現題目沒有提供的價格、日期、堂數或網址", token, "刪除未提供的具體資訊。"));

  const gate: GateIssue[] = runQualityGate(movieEchoDraftToText(draft, false), { platform: "facebook", brandId: guardBrand });
  for (const gateIssue of gate.filter((item) => item.level === "block")) problems.push(problem(gateIssue.code, gateIssue.message, "依發布前關卡修正。"));
  const unique = problems.filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
  return {
    bodyLength,
    problems: unique,
    hardHits: unique.map((item) => item.item),
    severity: unique.length ? (unique.some((item) => /正文|紅線|虛構|缺少|前三句|關鍵物件|對比|破折號|Markdown|療效|題目沒有/u.test(item.item)) ? "major" : "minor") : "pass",
    firstThreeContainMovie,
    objectInFirstHalf,
    objectInLastThree,
  };
}

export function parseMovieEchoAudit(raw: string, draft: MovieEchoDraft, movie: MovieCard): MovieEchoAuditResult {
  const parsed = extractJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "模型回覆不是完整 JSON" };
  const value = parsed as { problems?: unknown; daily_person?: unknown; movie_facts?: unknown };
  if (!Array.isArray(value.problems) || typeof value.daily_person !== "string" || !Array.isArray(value.movie_facts)) return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "JSON 缺少檢查欄位" };
  const dailyPerson = value.daily_person.trim();
  if (!dailyPerson || !draft.body.includes(dailyPerson)) return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "daily_person 不在正文" };
  if (movie.roleNames.includes(dailyPerson)) return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "daily_person 是電影角色" };
  const problems = value.problems.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const sentence = typeof row.sentence === "string" ? row.sentence : "";
    if (sentence && !draft.body.includes(sentence)) return [problem(String(row.item || "模型指出的句子不在正文"), sentence, String(row.fix || "請重新核對正文。"), "model")];
    return [problem(String(row.item || "未說明的檢查項目"), sentence, String(row.fix || ""), "model")];
  });
  const cardText = cardEvidenceText(movie);
  const movieFacts = value.movie_facts.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const sentence = String(row.sentence || "").trim();
    const cardEvidence = String(row.card_evidence || "").trim();
    if (!sentence) return [];
    if (!draft.body.includes(sentence)) problems.push(problem("模型列出的電影句子不在正文", sentence, "重新核對正文。", "model"));
    if (!cardEvidence || !cardText.includes(cardEvidence)) problems.push(problem("電影情節超出資料卡", sentence, "刪除卡片沒有支持的地點、物品、事件或對白。", "model"));
    return [{ sentence, cardEvidence }];
  });
  if (!movieFacts.length) problems.push(problem("模型沒有列出電影情節核對", "", "逐句列出正文中的電影情節與資料卡原文。", "model"));
  return { complete: true, problems, dailyPerson, movieFacts };
}

export function mergeMovieEchoProblems(program: MovieEchoProgramResult, audit: MovieEchoAuditResult): MovieEchoProblem[] {
  return [...program.problems, ...(audit.complete ? audit.problems : [])].filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
}

export function pickBestMovieEchoVersion(versions: MovieEchoVersion[]): MovieEchoVersion & { index: number } {
  const first = versions[0] || { draft: { title: "", body: "", hashtags: [] }, program: { bodyLength: 0, problems: [], hardHits: [], severity: "major" as const, firstThreeContainMovie: false, objectInFirstHalf: false, objectInLastThree: false }, audit: { complete: false, problems: [], dailyPerson: "", movieFacts: [] }, problems: [] };
  return versions.reduce<MovieEchoVersion & { index: number }>((best, current, index) => current.problems.length <= best.problems.length ? { ...current, index } : best, { ...first, index: 0 });
}

export function friendlyMovieEchoProblem(item: string): string {
  if (/E3-opener|很多人|大多數人|泛稱/u.test(item)) return "這一段的開頭太像泛泛而談";
  if (/E1-stuck|卡/u.test(item)) return "不要用這個詞描述讀者的處境";
  if (/brand_voice|品牌名稱當主詞/u.test(item)) return "品牌名稱不要代替作者說話";
  if (/daily_person|日常人物/u.test(item)) return "需要一位電影以外、有名字的人，先寫一個具體動作";
  return item.replace(/^Erick 規則\s*/u, "寫法規則：");
}
