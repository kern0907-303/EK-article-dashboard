import { appendD8Disclaimer, D8_FICTION_DISCLAIMER } from "./d8-rules";
import { buildMovieEchoAuditPrompt, buildMovieEchoRepairPrompt, buildMovieEchoWritingPrompt, pickMovieEchoDailyName } from "./prompt";
import { callMovieEchoModel, type MovieEchoPurpose, type MovieEchoUsage } from "./model";
import { applyMovieEchoFixes, checkMovieEchoProgramRules, mergeMovieEchoProblems, movieEchoDraftToText, movieEchoTextToDraft, mustFixProblems, parseMovieEchoAudit, parseMovieEchoDraft, parseMovieEchoFixes, referenceProblems, type MovieEchoAuditResult, type MovieEchoDraft, type MovieEchoProblem, type MovieEchoProgramResult } from "./check";
import { applyMechanicalFixes } from "@/lib/quality-gate";
import type { MovieCard } from "./movie-cards";

export type MovieEchoStep = "draft" | "audit" | "repair";
export interface MovieEchoStepResult { step: MovieEchoStep; attempt: number; chars: number; problems: MovieEchoProblem[]; provider: string }
export interface MovieEchoChangedSentence { original: string; replacement: string }
export interface MovieEchoSkippedFix { original: string; reason: string }
export interface MovieEchoResult {
  text: string;
  title: string;
  draft: MovieEchoDraft;
  movieId: string;
  brand: string;
  topic?: string;
  status: "可以用" | "有幾句一定要改" | "檢查沒有完成";
  program: MovieEchoProgramResult;
  audit: MovieEchoAuditResult;
  problems: MovieEchoProblem[];
  requiredProblems: MovieEchoProblem[];
  referenceProblems: MovieEchoProblem[];
  changedSentences: MovieEchoChangedSentence[];
  skippedFixes: MovieEchoSkippedFix[];
  steps: MovieEchoStepResult[];
  calls: MovieEchoUsage[];
  attemptedCalls: number;
  disclaimer: string;
  error?: string;
}

export interface MovieEchoDraftResult {
  success: boolean;
  draft: MovieEchoDraft;
  text: string;
  title: string;
  movieId: string;
  brand: string;
  topic: string;
  status: "可以用" | "檢查沒有完成";
  steps: MovieEchoStepResult[];
  calls: MovieEchoUsage[];
  attemptedCalls: number;
  program: MovieEchoProgramResult;
  dailyPersonName: string;
  error?: string;
}

function bodyChars(draft: MovieEchoDraft): number { return draft.body.replace(/\s+/gu, "").length; }
function textFor(draft: MovieEchoDraft): string { return appendD8Disclaimer(movieEchoDraftToText(draft, false)); }
function isModelDisclaimerLine(line: string): boolean {
  const value = line.trim();
  return /^(?:以上(?:故事|情境|內容)?(?:純屬|皆為|均為)|(?:故事|情境)為示意|虛構(?:人物|情境)|如有雷同)/u.test(value);
}
export function cleanMovieEchoDraft(draft: MovieEchoDraft): MovieEchoDraft {
  const mechanicallyFixed = applyMechanicalFixes(draft.body).text
    .split(/\r?\n/u)
    .filter((line) => !/^\s*-{3,}\s*$/u.test(line) && !isModelDisclaimerLine(line))
    .map((line) => line.replace(/[—–─―]+|--+/gu, "，"))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return { ...draft, body: mechanicallyFixed };
}
export function retainUnresolvedAuditProblems(audit: MovieEchoAuditResult | undefined, body: string): MovieEchoProblem[] {
  return (audit?.problems || []).filter((item) => item.mustFix && item.sentence && body.includes(item.sentence));
}
function emptyProgram(movie: MovieCard): MovieEchoProgramResult { return checkMovieEchoProgramRules({ title: "", body: "", hashtags: [] }, movie, ""); }
function emptyAudit(error: string): MovieEchoAuditResult { return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error }; }
function resultFor(input: { brand: string; topic: string; movie: MovieCard }, draft: MovieEchoDraft, program: MovieEchoProgramResult, audit: MovieEchoAuditResult, steps: MovieEchoStepResult[], calls: MovieEchoUsage[], attemptedCalls: number, changedSentences: MovieEchoChangedSentence[] = [], skippedFixes: MovieEchoSkippedFix[] = [], error?: string): MovieEchoResult {
  const problems = mergeMovieEchoProblems(program, audit);
  const required = mustFixProblems(problems);
  const references = referenceProblems(problems);
  return {
    text: textFor(draft), title: draft.title, draft, movieId: input.movie.id, brand: input.brand, topic: input.topic,
    status: error || (audit && !audit.complete) ? "檢查沒有完成" : (required.length ? "有幾句一定要改" : "可以用"),
    program, audit, problems, requiredProblems: required, referenceProblems: references,
    changedSentences, skippedFixes, steps, calls, attemptedCalls, disclaimer: D8_FICTION_DISCLAIMER, error,
  };
}

type Invoke = (prompt: string, purpose: MovieEchoPurpose, maxTokens: number) => Promise<{ text: string; usage: MovieEchoUsage }>;

function makeInvoke(onUsage?: (usage: MovieEchoUsage) => void): { invoke: Invoke; calls: MovieEchoUsage[]; getAttempts: () => number } {
  const calls: MovieEchoUsage[] = [];
  let attempts = 0;
  const invoke: Invoke = async (prompt, purpose, maxTokens) => {
    attempts += 1;
    const result = await callMovieEchoModel(prompt, purpose, maxTokens, (usage) => { calls.push(usage); onUsage?.(usage); });
    return result;
  };
  return { invoke, calls, getAttempts: () => attempts };
}

async function draftOnce(input: { brand: string; topic: string; movie: MovieCard; dailyPersonName: string }, invoke: Invoke, steps: MovieEchoStepResult[]): Promise<{ draft: MovieEchoDraft | null; error?: string }> {
  let lastError = "模型回覆不是完整 JSON";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await invoke(buildMovieEchoWritingPrompt(input), "draft", 16_000);
      const parsed = parseMovieEchoDraft(response.text);
      if (parsed.draft) {
        const draft = cleanMovieEchoDraft(parsed.draft);
        steps.push({ step: "draft", attempt, chars: bodyChars(draft), problems: [], provider: response.usage.provider });
        return { draft };
      }
      lastError = parsed.error || lastError;
    } catch (error) {
      throw error;
    }
  }
  return { draft: null, error: lastError };
}

async function auditOnce(input: { movie: MovieCard; draft: MovieEchoDraft }, invoke: Invoke, steps: MovieEchoStepResult[]): Promise<MovieEchoAuditResult> {
  let lastError = "模型檢查沒有回傳完整 JSON";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await invoke(buildMovieEchoAuditPrompt(input.draft.body, input.movie), "audit", 4000);
      const parsed = parseMovieEchoAudit(response.text, input.draft, input.movie);
      if (parsed.complete) {
        steps.push({ step: "audit", attempt, chars: bodyChars(input.draft), problems: parsed.problems, provider: response.usage.provider });
        return parsed;
      }
      lastError = parsed.error || lastError;
    } catch (error) {
      throw error;
    }
  }
  return { complete: false, problems: [], dailyPerson: "", movieFacts: [], error: lastError };
}

async function repairOnce(input: { movie: MovieCard; draft: MovieEchoDraft; problems: MovieEchoProblem[] }, invoke: Invoke, steps: MovieEchoStepResult[]): Promise<{ draft: MovieEchoDraft; changed: MovieEchoChangedSentence[]; skipped: MovieEchoSkippedFix[]; error?: string }> {
  if (!input.problems.length) return { draft: input.draft, changed: [], skipped: [] };
  let lastError = "模型回覆不是 fixes JSON";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await invoke(buildMovieEchoRepairPrompt(input.draft.body, input.problems, input.movie), "repair", 6000);
      const parsed = parseMovieEchoFixes(response.text);
      if (parsed.fixes) {
        const applied = applyMovieEchoFixes(input.draft, parsed.fixes);
        applied.draft = cleanMovieEchoDraft(applied.draft);
        const program = checkMovieEchoProgramRules(applied.draft, input.movie, "");
        steps.push({ step: "repair", attempt, chars: bodyChars(applied.draft), problems: program.problems, provider: response.usage.provider });
        return applied;
      }
      lastError = parsed.error || lastError;
    } catch (error) {
      throw error;
    }
  }
  return { draft: input.draft, changed: [], skipped: [], error: lastError };
}

export async function createMovieEchoDraft(input: { brand: string; topic: string; movie: MovieCard; recentNames?: string[]; dailyPersonName?: string; onUsage?: (usage: MovieEchoUsage) => void }): Promise<MovieEchoDraftResult> {
  const steps: MovieEchoStepResult[] = [];
  const { invoke, calls, getAttempts } = makeInvoke(input.onUsage);
  const dailyPersonName = input.dailyPersonName || pickMovieEchoDailyName(input.recentNames || []);
  const first = await draftOnce({ ...input, dailyPersonName }, invoke, steps);
  if (!first.draft) {
    return { success: false, draft: { title: "", body: "", hashtags: [] }, text: "", title: "", movieId: input.movie.id, brand: input.brand, topic: input.topic, status: "檢查沒有完成", steps, calls, attemptedCalls: getAttempts(), program: emptyProgram(input.movie), dailyPersonName, error: first.error };
  }
  return { success: true, draft: first.draft, text: textFor(first.draft), title: first.draft.title, movieId: input.movie.id, brand: input.brand, topic: input.topic, status: "檢查沒有完成", steps, calls, attemptedCalls: getAttempts(), program: checkMovieEchoProgramRules(first.draft, input.movie, input.topic), dailyPersonName };
}

export async function auditMovieEcho(input: { brand: string; topic: string; movie: MovieCard; draft: MovieEchoDraft; priorSteps?: MovieEchoStepResult[]; priorCalls?: MovieEchoUsage[]; priorAttempts?: number; onUsage?: (usage: MovieEchoUsage) => void }): Promise<MovieEchoResult> {
  const steps = [...(input.priorSteps || [])];
  const calls = [...(input.priorCalls || [])];
  const local = makeInvoke((usage) => { calls.push(usage); input.onUsage?.(usage); });
  const audit = await auditOnce({ movie: input.movie, draft: input.draft }, local.invoke, steps);
  const program = checkMovieEchoProgramRules(input.draft, input.movie, input.topic);
  return resultFor(input, input.draft, program, audit, steps, calls, (input.priorAttempts || 0) + local.getAttempts());
}

export async function repairMovieEcho(input: { brand: string; topic: string; movie: MovieCard; draft: MovieEchoDraft; problems: MovieEchoProblem[]; priorAudit?: MovieEchoAuditResult; priorSteps?: MovieEchoStepResult[]; priorCalls?: MovieEchoUsage[]; priorAttempts?: number; onUsage?: (usage: MovieEchoUsage) => void }): Promise<MovieEchoResult> {
  const steps = [...(input.priorSteps || [])];
  const calls = [...(input.priorCalls || [])];
  const local = makeInvoke((usage) => { calls.push(usage); input.onUsage?.(usage); });
  const repaired = await repairOnce({ movie: input.movie, draft: input.draft, problems: mustFixProblems(input.problems) }, local.invoke, steps);
  const program = checkMovieEchoProgramRules(repaired.draft, input.movie, input.topic);
  const unresolvedAuditProblems = retainUnresolvedAuditProblems(input.priorAudit, repaired.draft.body);
  const audit: MovieEchoAuditResult = input.priorAudit
    ? { ...input.priorAudit, complete: true, problems: unresolvedAuditProblems }
    : { complete: true, problems: [], dailyPerson: "", movieFacts: [] };
  return resultFor(input, repaired.draft, program, audit, steps, calls, (input.priorAttempts || 0) + local.getAttempts(), repaired.changed, repaired.skipped, repaired.error);
}

export async function generateMovieEcho(input: { brand: string; topic: string; movie: MovieCard; onUsage?: (usage: MovieEchoUsage) => void }): Promise<MovieEchoResult> {
  const draft = await createMovieEchoDraft(input);
  if (!draft.success) {
    return resultFor(input, draft.draft, emptyProgram(input.movie), emptyAudit(draft.error || "初稿沒有完成"), draft.steps, draft.calls, draft.attemptedCalls, [], [], draft.error);
  }
  const audited = await auditMovieEcho({ ...input, draft: draft.draft, priorSteps: draft.steps, priorCalls: draft.calls, priorAttempts: draft.attemptedCalls });
  const required = mustFixProblems(audited.problems);
  if (!required.length) return audited;
  return repairMovieEcho({ ...input, draft: audited.draft, problems: required, priorAudit: audited.audit, priorSteps: audited.steps, priorCalls: audited.calls, priorAttempts: audited.attemptedCalls });
}

export async function recheckMovieEchoText(input: { brand: string; topic: string; movie: MovieCard; text: string; onUsage?: (usage: MovieEchoUsage) => void }): Promise<MovieEchoResult> {
  const draft = movieEchoTextToDraft(input.text);
  return auditMovieEcho({ ...input, draft });
}
