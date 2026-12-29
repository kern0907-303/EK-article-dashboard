import { enforceCopyRules, runQualityGate } from "@/lib/quality-gate";
import { stripDashes } from "@/lib/plain-text";
import { appendD8Disclaimer, D8_FICTION_DISCLAIMER } from "./d8-rules";
import { buildMovieEchoAuditPrompt, buildMovieEchoWritingPrompt } from "./prompt";
import { callMovieEchoModel, type MovieEchoUsage } from "./model";
import { checkMovieEchoProgramRules, mergeMovieEchoProblems, parseMovieEchoAudit, pickBestMovieEchoVersion, type MovieEchoAuditResult, type MovieEchoProblem, type MovieEchoProgramResult } from "./check";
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
  movieId: string;
  brand: string;
  status: "pass" | "minor" | "major" | "檢查沒有完成";
  program: MovieEchoProgramResult;
  audit: MovieEchoAuditResult;
  problems: MovieEchoProblem[];
  steps: MovieEchoStepResult[];
  calls: MovieEchoUsage[];
  rewriteProviders: string[];
  disclaimer: string;
}

function bodyChars(text: string): number {
  return String(text || "").split(/\r?\n/u).slice(1).join("").replace(/以上故事純屬虛構，如有雷同，純屬巧合。/gu, "").replace(/\s+/gu, "").length;
}

function titleOf(text: string): string { return String(text || "").split(/\r?\n/u).map((line) => line.trim()).find(Boolean) || ""; }

function cleanMovieEchoForPublish(text: string): string {
  const lines = String(text || "").trim().split(/\r?\n/u);
  const hasDisclaimer = lines.at(-1)?.trim() === D8_FICTION_DISCLAIMER;
  const body = hasDisclaimer ? lines.slice(0, -1).join("\n") : lines.join("\n");
  const plain = stripDashes(body)
    .split(/\r?\n/u)
    .filter((line) => !/(?:以上(?:情境|電影情節)|虛構人物|如有雷同，純屬巧合)/u.test(line))
    .join("\n")
    .replace(/\*\*/gu, "")
    .replace(/^\s*#{1,6}(?=\s)\s*/gmu, "")
    .trim();
  return appendD8Disclaimer(plain);
}

type InvokeMovieEchoModel = (prompt: string, purpose: MovieEchoUsage["purpose"], maxTokens: number) => Promise<{ text: string; usage: MovieEchoUsage }>;

async function auditOnce(text: string, movie: MovieCard, callCount: () => number, calls: MovieEchoUsage[], steps: MovieEchoStepResult[], invoke: InvokeMovieEchoModel): Promise<MovieEchoAuditResult> {
  const prompt = buildMovieEchoAuditPrompt(text, movie);
  let lastError = "模型檢查沒有回傳完整 JSON";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (callCount() >= 8) break;
    try {
      const response = await invoke(prompt, "audit", 3000);
      const parsed = parseMovieEchoAudit(response.text, text, movie);
      if (parsed.complete) {
        steps.push({ step: "audit", attempt, chars: bodyChars(text), problems: parsed.problems, provider: response.usage.provider });
        return parsed;
      }
      lastError = parsed.error || lastError;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }
  steps.push({ step: "audit", attempt: 2, chars: bodyChars(text), problems: [], provider: calls.at(-1)?.provider || "anthropic" });
  return { complete: false, problems: [], dailyPerson: "", error: lastError };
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
  const versions: Array<{ text: string; problems: MovieEchoProblem[] }> = [];
  let current = "";
  let finalAudit: MovieEchoAuditResult = { complete: false, problems: [], dailyPerson: "", error: "尚未檢查" };
  let lastProgram: MovieEchoProgramResult = checkMovieEchoProgramRules("", input.movie, input.topic);

  const draft = await invoke(buildMovieEchoWritingPrompt(input), "draft", 4000);
  steps.push({ step: "draft", attempt: 0, chars: bodyChars(draft.text), problems: [], provider: draft.usage.provider });
  current = draft.text.trim();

  for (let round = 0; round <= 2; round += 1) {
    lastProgram = checkMovieEchoProgramRules(current, input.movie, input.topic);
    finalAudit = await auditOnce(current, input.movie, () => attemptedCalls, calls, steps, invoke);
    if (!finalAudit.complete) {
      versions.push({ text: current, problems: lastProgram.problems });
      break;
    }
    const problems = mergeMovieEchoProblems(lastProgram, finalAudit);
    versions.push({ text: current, problems });
    if (!problems.length || round === 2 || attemptedCalls >= 8) break;
    const rewrite = await invoke(buildMovieEchoWritingPrompt({ ...input, previous: current, problems }), "rewrite", 4000);
    steps.push({ step: "rewrite", attempt: round + 1, chars: bodyChars(rewrite.text), problems: [], provider: rewrite.usage.provider });
    current = rewrite.text.trim();
  }

  if (!versions.length) versions.push({ text: current, problems: lastProgram.problems });
  const best = pickBestMovieEchoVersion(versions);
  const selectedAudit = finalAudit.complete ? finalAudit : { complete: false, problems: [], dailyPerson: "", error: finalAudit.error };
  const withDisclaimer = cleanMovieEchoForPublish(best.text);
  const enforced = enforceCopyRules(withDisclaimer, "facebook");
  const selectedProgram = checkMovieEchoProgramRules(enforced.text, input.movie, input.topic);
  const auditAfterClean = { ...selectedAudit, problems: selectedAudit.problems.filter((item) => !item.sentence || enforced.text.includes(item.sentence)) };
  const finalProblems = auditAfterClean.complete ? mergeMovieEchoProblems(selectedProgram, auditAfterClean) : selectedProgram.problems;
  const gate = runQualityGate(enforced.text, { platform: "facebook", brandId: input.brand.toUpperCase() });
  const gateProblems = gate.filter((item) => item.level === "block" && item.code !== "disclaimer").map((item) => ({ item: item.code, sentence: item.message, fix: "依發布前關卡修正。", source: "program" as const }));
  const problems = [...finalProblems, ...gateProblems].filter((item, index, all) => all.findIndex((other) => other.item === item.item && other.sentence === item.sentence) === index);
  const status = !selectedAudit.complete ? "檢查沒有完成" : problems.length ? (problems.some((item) => /正文|紅線|虛構|缺少|前三句|關鍵物件|對比|Markdown|療效|價格|日期|網址/u.test(item.item)) ? "major" : "minor") : "pass";
  return {
    text: enforced.text,
    title: titleOf(enforced.text), movieId: input.movie.id, brand: input.brand,
    status, program: selectedProgram, audit: auditAfterClean, problems,
    steps, calls, rewriteProviders: calls.filter((call) => call.purpose === "rewrite").map((call) => call.provider),
    disclaimer: D8_FICTION_DISCLAIMER,
  };
}
