import { enforceCopyRules, runQualityGate } from "@/lib/quality-gate";
import { stripDashes } from "@/lib/plain-text";
import { appendD8Disclaimer, D8_FICTION_DISCLAIMER } from "./d8-rules";
import { buildMovieEchoAuditPrompt, buildMovieEchoWritingPrompt } from "./prompt";
import { callMovieEchoModel, type MovieEchoUsage } from "./model";
import { checkMovieEchoProgramRules, mergeMovieEchoProblems, movieEchoDraftToText, movieEchoTextToDraft, parseMovieEchoAudit, parseMovieEchoDraft, pickBestMovieEchoVersion, type MovieEchoAuditResult, type MovieEchoDraft, type MovieEchoProblem, type MovieEchoProgramResult, type MovieEchoVersion } from "./check";
import type { MovieCard } from "./movie-cards";

export type MovieEchoStep = "draft" | "audit" | "rewrite";
export interface MovieEchoStepResult {
  step: MovieEchoStep;
  attempt: number;
  chars: number;
  problems: MovieEchoProblem[];
  provider: string;
}
export interface MovieEchoResult {
  text: string;
  title: string;
  draft: MovieEchoDraft;
  movieId: string;
  brand: string;
  status: "pass" | "minor" | "major" | "檢查沒有完成";
  program: MovieEchoProgramResult;
  audit: MovieEchoAuditResult;
  problems: MovieEchoProblem[];
  steps: MovieEchoStepResult[];
  calls: MovieEchoUsage[];
  attemptedCalls: number;
  rewriteProviders: string[];
  disclaimer: string;
}

function bodyChars(draft: MovieEchoDraft): number { return draft.body.replace(/\s+/gu, "").length; }

function cleanDraftForPublish(draft: MovieEchoDraft): MovieEchoDraft {
  const body = stripDashes(draft.body)
    .split(/\r?\n/u)
    .filter((line) => !/(?:以上(?:情境|電影情節)|虛構人物|如有雷同，純屬巧合)/u.test(line))
    .join("\n")
    .replace(/\*\*/gu, "")
    .replace(/^\s*#{1,6}(?=\s)\s*/gmu, "")
    .trim();
  const hashtags = draft.hashtags.map((tag) => tag.replace(/^#/u, "").trim()).filter((tag) => /^[\p{Script=Han}]{2,12}$/u.test(tag)).slice(0, 5);
  return { title: draft.title.replace(/[【】]/gu, "").trim(), body, hashtags };
}

type InvokeMovieEchoModel = (prompt: string, purpose: MovieEchoUsage["purpose"], maxTokens: number) => Promise<{ text: string; usage: MovieEchoUsage }>;

async function callDraft(prompt: string, attempt: number, invoke: InvokeMovieEchoModel, steps: MovieEchoStepResult[]): Promise<{ draft: MovieEchoDraft | null; error?: string }> {
  let error = "模型回覆不是完整 JSON";
  for (let retry = 1; retry <= 2; retry += 1) {
    try {
      const response = await invoke(prompt, attempt === 0 ? "draft" : "rewrite", 4000);
      const parsed = parseMovieEchoDraft(response.text);
      if (parsed.draft) {
        steps.push({ step: attempt === 0 ? "draft" : "rewrite", attempt: retry === 1 ? attempt : attempt + 1, chars: bodyChars(parsed.draft), problems: [], provider: response.usage.provider });
        return parsed;
      }
      error = parsed.error || error;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : error;
    }
  }
  return { draft: null, error };
}

async function auditOnce(draft: MovieEchoDraft, movie: MovieCard, callCount: () => number, calls: MovieEchoUsage[], steps: MovieEchoStepResult[], invoke: InvokeMovieEchoModel): Promise<MovieEchoAuditResult> {
  const prompt = buildMovieEchoAuditPrompt(movieEchoDraftToText(draft, false), movie);
  let lastError = "模型檢查沒有回傳完整 JSON";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (callCount() >= 8) break;
    try {
      const response = await invoke(prompt, "audit", 3000);
      const parsed = parseMovieEchoAudit(response.text, draft, movie);
      if (parsed.complete) {
        steps.push({ step: "audit", attempt, chars: bodyChars(draft), problems: parsed.problems, provider: response.usage.provider });
        return parsed;
      }
      lastError = parsed.error || lastError;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }
  steps.push({ step: "audit", attempt: 2, chars: bodyChars(draft), problems: [], provider: calls.at(-1)?.provider || "anthropic" });
  return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: lastError };
}

function incompleteResult(input: { brand: string; movie: MovieCard }, draft: MovieEchoDraft, program: MovieEchoProgramResult, audit: MovieEchoAuditResult, steps: MovieEchoStepResult[], calls: MovieEchoUsage[], attemptedCalls: number, problems: MovieEchoProblem[]): MovieEchoResult {
  const text = appendD8Disclaimer(movieEchoDraftToText(draft, false));
  return { text, title: draft.title, draft, movieId: input.movie.id, brand: input.brand, status: "檢查沒有完成", program, audit, problems, steps, calls, attemptedCalls, rewriteProviders: calls.filter((call) => call.purpose === "rewrite").map((call) => call.provider), disclaimer: D8_FICTION_DISCLAIMER };
}

export async function generateMovieEcho(input: {
  brand: string;
  topic: string;
  movie: MovieCard;
  onUsage?: (usage: MovieEchoUsage) => void;
}): Promise<MovieEchoResult> {
  const calls: MovieEchoUsage[] = [];
  const steps: MovieEchoStepResult[] = [];
  let attemptedCalls = 0;
  const invoke: InvokeMovieEchoModel = async (prompt, purpose, maxTokens) => {
    if (attemptedCalls >= 8) throw new Error("電影呼應模型呼叫已達上限");
    attemptedCalls += 1;
    return callMovieEchoModel(prompt, purpose, maxTokens, (value) => { calls.push(value); input.onUsage?.(value); });
  };
  const versions: MovieEchoVersion[] = [];
  let current: MovieEchoDraft | null = null;
  let formatFailure = "";
  const first = await callDraft(buildMovieEchoWritingPrompt(input), 0, invoke, steps);
  if (!first.draft) {
    formatFailure = first.error || "初稿 JSON 無法讀取";
    const empty: MovieEchoDraft = { title: "", body: "", hashtags: [] };
    return incompleteResult(input, empty, checkMovieEchoProgramRules(empty, input.movie, input.topic), { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: formatFailure }, steps, calls, attemptedCalls, []);
  }
  current = first.draft;

  for (let round = 0; round <= 2 && current; round += 1) {
    const program = checkMovieEchoProgramRules(current, input.movie, input.topic);
    const audit = await auditOnce(current, input.movie, () => attemptedCalls, calls, steps, invoke);
    if (!audit.complete) {
      versions.push({ draft: current, program, audit, problems: program.problems });
      formatFailure = audit.error || "檢查 JSON 無法讀取";
      break;
    }
    const problems = mergeMovieEchoProblems(program, audit);
    versions.push({ draft: current, program, audit, problems });
    if (!problems.length || round === 2 || attemptedCalls >= 8) break;
    const rewrite = await callDraft(buildMovieEchoWritingPrompt({ ...input, previous: JSON.stringify(current), problems }), round + 1, invoke, steps);
    if (!rewrite.draft) { formatFailure = rewrite.error || "重寫 JSON 無法讀取"; break; }
    current = rewrite.draft;
  }

  const best = pickBestMovieEchoVersion(versions);
  const cleanedDraft = cleanDraftForPublish(best.draft);
  const enforced = enforceCopyRules(appendD8Disclaimer(movieEchoDraftToText(cleanedDraft, false)), "facebook");
  const finalDraft = movieEchoTextToDraft(enforced.text);
  const selectedProgram = checkMovieEchoProgramRules(finalDraft, input.movie, input.topic);
  const auditAfterClean = { ...best.audit, problems: best.audit.problems.filter((item) => !item.sentence || finalDraft.body.includes(item.sentence)) };
  const finalProblems = auditAfterClean.complete ? mergeMovieEchoProblems(selectedProgram, auditAfterClean) : selectedProgram.problems;
  const gate = runQualityGate(enforced.text, { platform: "facebook", brandId: input.brand.toUpperCase() });
  const gateProblems = gate.filter((item) => item.level === "block").map((item) => ({ item: item.code, sentence: item.message, fix: "依發布前關卡修正。", source: "program" as const }));
  const problems = [...finalProblems, ...gateProblems].filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
  const status = formatFailure || !best.audit.complete ? "檢查沒有完成" : problems.length ? (problems.some((item) => /正文|紅線|虛構|缺少|前三句|關鍵物件|對比|破折號|Markdown|療效|價格|日期|網址/u.test(item.item)) ? "major" : "minor") : "pass";
  return { text: enforced.text, title: finalDraft.title, draft: finalDraft, movieId: input.movie.id, brand: input.brand, status, program: selectedProgram, audit: auditAfterClean, problems, steps, calls, attemptedCalls, rewriteProviders: calls.filter((call) => call.purpose === "rewrite").map((call) => call.provider), disclaimer: D8_FICTION_DISCLAIMER };
}

export function recheckMovieEchoText(input: { brand: string; topic: string; movie: MovieCard; text: string }): Omit<MovieEchoResult, "calls" | "attemptedCalls" | "rewriteProviders"> {
  const draft = movieEchoTextToDraft(input.text);
  const enforced = enforceCopyRules(appendD8Disclaimer(movieEchoDraftToText(draft, false)), "facebook");
  const finalDraft = movieEchoTextToDraft(enforced.text);
  const program = checkMovieEchoProgramRules(finalDraft, input.movie, input.topic);
  const gate = runQualityGate(enforced.text, { platform: "facebook", brandId: input.brand.toUpperCase() });
  const problems = [...program.problems, ...gate.filter((item) => item.level === "block").map((item) => ({ item: item.code, sentence: item.message, fix: "依發布前關卡修正。", source: "program" as const }))].filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
  const status = problems.length ? "major" : "檢查沒有完成";
  return { text: enforced.text, title: finalDraft.title, draft: finalDraft, movieId: input.movie.id, brand: input.brand, status, program, audit: { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: "手動修改後尚未重新跑模型檢查" }, problems, steps: [], disclaimer: D8_FICTION_DISCLAIMER };
}
