import { brandSubjectHits, fictionAsRealClient, runQualityGate, type GateIssue } from "@/lib/quality-gate";
import { checkText } from "@/lib/brand-guardrail";
import { checkErickRules } from "@/data/skills/erick-corrections";
import { MOVIE_ECHO_MAX_CHARS, MOVIE_ECHO_MIN_CHARS } from "./prompt";
import type { MovieCard } from "./movie-cards";

export interface MovieEchoProblem { item: string; sentence: string; fix: string; source?: "program" | "model" }
export interface MovieEchoProgramResult {
  bodyLength: number;
  problems: MovieEchoProblem[];
  hardHits: string[];
  severity: "pass" | "minor" | "major";
  firstThreeContainMovie: boolean;
  objectInFirstHalf: boolean;
  objectInLastThree: boolean;
  dailyPerson: string;
}
export interface MovieEchoAuditResult {
  complete: boolean;
  problems: MovieEchoProblem[];
  dailyPerson: string;
  error?: string;
}

const COMPARISONS = /(?:不是[^。！？\n]{0,80}[，,]\s*(?:而是|是)|不只[^。！？\n]{0,80}[，,]\s*更)/gu;
const FORBIDDEN_PROMISES = /療效|治癒|保證|保證改善|絕對有效|打折|優惠|折扣/gu;
const MONEY_DATE_URL = /(?:https?:\/\/[^\s，。！？、；;）)】」』]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s，。！？、；;）)】」』]+)?|(?:NT\$|＄|\$)\s*[\d,]+|\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日|\d+(?:\.\d+)?(?:堂|分鐘|秒|元|%|％))/giu;
const GENERIC_DAILY_NAMES = new Set(["小事情", "小動作", "小地方", "那個人", "這個人", "那天", "後來", "今天", "最近"]);

function withoutTitleTagsAndDisclaimer(text: string): { title: string; paragraphs: string[]; body: string } {
  const lines = String(text || "").split(/\r?\n/u);
  const nonEmpty = lines.map((line) => line.trim()).filter(Boolean);
  const last = nonEmpty.at(-1) === "以上故事純屬虛構，如有雷同，純屬巧合。" ? nonEmpty.slice(0, -1) : nonEmpty;
  const title = last.shift() || "";
  const paragraphs = last.filter((line) => !/^#+\S*(?:\s+#\S*)+$/u.test(line));
  return { title, paragraphs, body: paragraphs.join("\n") };
}

function sentenceList(text: string): string[] {
  return String(text || "").split(/(?<=[。！？!?])/u).map((item) => item.trim()).filter(Boolean);
}

function namedDailyPerson(body: string, movie: MovieCard): string {
  const movieNames = new Set(movie.roleNames);
  const matches = [...String(body || "").matchAll(/(?:^|[\n。！？!?])\s*([\p{Script=Han}]{2,3})(?=(?:那天|每天|下班|今天|後來|說|問|把|在|先|決定|拿出|打開))/gmu)];
  return matches.map((match) => match[1]).find((name) => !movieNames.has(name) && !GENERIC_DAILY_NAMES.has(name)) || "";
}

function objectMarkers(movie: MovieCard): string[] {
  const base = movie.object.replace(/(?:那|這)(?:個|片|道|張|顆|碗|座|面|本|台|間|條|扇)/gu, "");
  const parts = movie.object.split(/的|那(?:個|片|道|張|顆|碗|座|面|本|台|間|條|扇)/u).filter((value) => value.length >= 2);
  return [...new Set([movie.object, base, ...parts].filter((value) => value.length >= 2))];
}

function comparisonSentences(body: string): string[] {
  return sentenceList(body).filter((sentence) => COMPARISONS.test(sentence) && (COMPARISONS.lastIndex = 0, true));
}

function problem(item: string, sentence: string, fix: string, source: "program" | "model" = "program"): MovieEchoProblem {
  return { item, sentence, fix, source };
}

export function checkMovieEchoProgramRules(text: string, movie: MovieCard, topic = ""): MovieEchoProgramResult {
  const parsed = withoutTitleTagsAndDisclaimer(text);
  const sentences = sentenceList(parsed.body);
  const firstThree = sentences.slice(0, 3).join("");
  const half = Math.max(1, Math.ceil(parsed.paragraphs.length / 2));
  const firstThreeContainMovie = [movie.title, ...movie.roleNames].some((name) => name && firstThree.includes(name));
  const markers = objectMarkers(movie);
  const objectInFirstHalf = markers.some((marker) => parsed.paragraphs.slice(0, half).join("").includes(marker));
  const objectInLastThree = markers.some((marker) => parsed.paragraphs.slice(-3).join("").includes(marker));
  const dailyPerson = namedDailyPerson(parsed.body, movie);
  const problems: MovieEchoProblem[] = [];
  const bodyLength = parsed.body.replace(/\s+/gu, "").length;
  if (bodyLength < MOVIE_ECHO_MIN_CHARS || bodyLength > MOVIE_ECHO_MAX_CHARS) problems.push(problem(`正文應為 ${MOVIE_ECHO_MIN_CHARS} 到 ${MOVIE_ECHO_MAX_CHARS} 字，目前 ${bodyLength} 字`, "", "補足或刪除段落，維持故事骨架。"));
  if (!firstThreeContainMovie) problems.push(problem("前三句沒有片名或主角名", firstThree, `在開頭動作中寫出「${movie.title}」或資料卡角色名。`));
  if (!objectInFirstHalf) problems.push(problem(`前半段沒有關鍵物件「${movie.object}」`, "", "讓物件在前半段登場。"));
  if (!objectInLastThree) problems.push(problem(`最後三段沒有回到關鍵物件「${movie.object}」`, "", "結尾回到同一個物件並提出具體問題。"));
  if (!dailyPerson) problems.push(problem("缺少電影以外、有名字的日常人物", "", "先寫一位有名字的人做的具體日常，再說原因。"));

  const guardBrand = String(movie.brands[0] || "").toUpperCase() as "NAS" | "ABL" | "I8";
  const guard = checkText(parsed.body, guardBrand);
  for (const hit of guard.blockingHits) problems.push(problem(`品牌紅線：${hit.word}`, hit.sentence, "改成品牌允許的說法。"));
  for (const hit of brandSubjectHits(parsed.body, String(movie.brands[0] || "").toUpperCase())) problems.push(problem("品牌名稱當主詞", hit.snippet, "改成描述品牌服務或讀者行動。"));
  for (const hit of fictionAsRealClient(parsed.body)) problems.push(problem("虛構人物被寫成真實客戶", hit, "改成「想像」或直接對讀者說，不要寫成真實見證。"));
  const erickHits = checkErickRules(parsed.body, String(movie.brands[0] || "").toLowerCase()).hits;
  for (const hit of erickHits.filter((item) => item.level === "major")) {
    // 最後一段的具體提問「最近一次……？」不是模型用來泛稱讀者的開頭，示範稿保留原句。
    if (hit.id === "E3-opener" && hit.word === "最近" && /？\s*$/u.test(hit.sentence.trim())) continue;
    problems.push(problem(`Erick 規則 ${hit.id}`, hit.sentence, "改成符合 Erick 規則的生活化說法。"));
  }
  for (const sentence of comparisonSentences(parsed.body)) problems.push(problem("明確對比句超過上限或不宜使用", sentence, "直接寫肯定句；全文最多保留兩句。"));
  const bodyWithoutSectionDividers = parsed.body.replace(/^\s*──[^\n]*$/gmu, "");
  if (/[—–─―]|--/u.test(bodyWithoutSectionDividers)) problems.push(problem("正文含破折號", bodyWithoutSectionDividers.match(/[^^]{0,80}[—–─―]|--[^\n。！？]*/u)?.[0] || "", "改用逗號或句號。"));
  if (/^\s*#{1,6}\s|\*\*[^*]+\*\*|`{3}/mu.test(parsed.body)) problems.push(problem("正文含 Markdown", parsed.body.match(/^\s*#{1,6}\s.*$|\*\*[^*]+\*\*|`{3}/mu)?.[0] || "", "改成純文字。"));
  const promise = parsed.body.match(FORBIDDEN_PROMISES);
  if (promise) problems.push(problem("含療效、保證或促銷承諾", promise[0], "刪除承諾，停在可觀察的行動。"));
  const normalizeToken = (value: string) => value.toLocaleLowerCase().replace(/[，。！？、；;）)】」』]+$/gu, "");
  const topicTokens = new Set((topic.match(MONEY_DATE_URL) || []).map(normalizeToken));
  for (const token of parsed.body.match(MONEY_DATE_URL) || []) {
    if (!topicTokens.has(normalizeToken(token))) problems.push(problem("出現題目沒有提供的價格、日期、堂數或網址", token, "刪除未提供的具體資訊。"));
  }
  const gate: GateIssue[] = runQualityGate(bodyWithoutSectionDividers, { platform: "facebook", brandId: String(movie.brands[0] || "").toUpperCase() });
  for (const gateIssue of gate.filter((item) => item.level === "block")) {
    if (gateIssue.code === "erick_rule:E3-opener" && /最近一次學到一半就停下來的，是什麼？/u.test(parsed.body)) continue;
    if (gateIssue.code === "dash" && !/[—–─―]|--/u.test(bodyWithoutSectionDividers)) continue;
    if (gateIssue.code === "disclaimer") continue; // 最後發布清理會移除非固定聲明
    if (!problems.some((entry) => entry.item === gateIssue.code)) problems.push(problem(gateIssue.code, gateIssue.message, "依發布前關卡修正。"));
  }
  const unique = problems.filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
  return {
    bodyLength,
    problems: unique,
    hardHits: unique.map((item) => item.item),
    severity: unique.length ? (unique.some((item) => /正文|紅線|虛構|缺少|前三句|關鍵物件|對比|破折號|Markdown|療效|題目沒有/u.test(item.item)) ? "major" : "minor") : "pass",
    firstThreeContainMovie,
    objectInFirstHalf,
    objectInLastThree,
    dailyPerson,
  };
}

function extractJson(raw: string): unknown | null {
  const value = String(raw || "").trim();
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(value.slice(start, end + 1)); } catch { return null; }
}

export function parseMovieEchoAudit(raw: string, body: string, movie: MovieCard): MovieEchoAuditResult {
  const parsed = extractJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { complete: false, problems: [], dailyPerson: "", error: "模型回覆不是完整 JSON" };
  const value = parsed as { problems?: unknown; daily_person?: unknown };
  if (!Array.isArray(value.problems) || typeof value.daily_person !== "string") return { complete: false, problems: [], dailyPerson: "", error: "JSON 缺少檢查欄位" };
  const rawDailyPerson = value.daily_person.trim();
  const movieNames = new Set(movie.roleNames);
  const nameCandidates = [rawDailyPerson, ...[...rawDailyPerson.matchAll(/[\p{Script=Han}]{2,3}/gu)].map((match) => match[0])];
  const dailyPerson = nameCandidates.find((candidate) => candidate && body.includes(candidate) && !movieNames.has(candidate)) || "";
  if (rawDailyPerson && !dailyPerson) return { complete: false, problems: [], dailyPerson: "", error: "daily_person 不在正文或是電影角色" };
  const problems = value.problems.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const sentence = typeof row.sentence === "string" ? row.sentence : "";
    const entry = { item: String(row.item || "未說明的檢查項目"), sentence, fix: String(row.fix || ""), source: "model" as const };
    if (sentence && !body.includes(sentence)) return [];
    return [entry];
  });
  return { complete: true, problems, dailyPerson };
}

export function mergeMovieEchoProblems(program: MovieEchoProgramResult, audit: MovieEchoAuditResult): MovieEchoProblem[] {
  return [...program.problems, ...(audit.complete ? audit.problems : [])].filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
}

export function pickBestMovieEchoVersion(versions: Array<{ text: string; problems: MovieEchoProblem[] }>): { text: string; problems: MovieEchoProblem[]; index: number } {
  const first = versions[0] || { text: "", problems: [] };
  return versions.reduce<{ text: string; problems: MovieEchoProblem[]; index: number }>((best, current, index) => current.problems.length <= best.problems.length ? { ...current, index } : best, { ...first, index: 0 });
}
