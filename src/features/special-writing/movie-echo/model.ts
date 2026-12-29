import { anthropicFor } from "@/lib/anthropic-cache";

const anthropicFetch = anthropicFor("special-writing/movie-echo");

export type MovieEchoPurpose = "draft" | "audit" | "repair";

export interface MovieEchoUsage {
  provider: "anthropic";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheCreationInputTokens: number | null;
  cacheReadInputTokens: number | null;
  estimatedCostUsd: number | null;
  succeeded: boolean;
  purpose: MovieEchoPurpose;
  stopReason?: string | null;
}

export interface MovieEchoModelResult { text: string; usage: MovieEchoUsage }

const MODEL_RATES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
};

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
    .replace(/Bearer\s+\S+/giu, "Bearer [已遮蔽]")
    .replace(/[\r\n\t]+/gu, " ")
    .slice(0, 400);
}

export function specialWritingModel(purpose: MovieEchoPurpose): string {
  return purpose === "audit" ? "claude-sonnet-4-6" : (process.env.SPECIAL_WRITING_MODEL || "claude-opus-5-6");
}

export function estimateMovieEchoCost(model: string, usage: { inputTokens?: number | null; outputTokens?: number | null; cacheCreationInputTokens?: number | null; cacheReadInputTokens?: number | null }): number | null {
  const rates = MODEL_RATES[model];
  if (!rates) return null;
  const input = Number(usage.inputTokens) || 0;
  const output = Number(usage.outputTokens) || 0;
  const cacheWrite = Number(usage.cacheCreationInputTokens) || 0;
  const cacheRead = Number(usage.cacheReadInputTokens) || 0;
  return Number(((input * rates.input + output * rates.output + cacheWrite * rates.input * 1.25 + cacheRead * rates.cacheRead) / 1_000_000).toFixed(8));
}

export async function callMovieEchoModel(prompt: string, purpose: MovieEchoPurpose, maxTokens: number, onUsage?: (usage: MovieEchoUsage) => void): Promise<MovieEchoModelResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY || "";
  if (!apiKey) throw new Error("Anthropic 金鑰未設定");
  const model = specialWritingModel(purpose);
  const requestBody: Record<string, unknown> = {
    model,
    max_tokens: Math.max(1, Math.floor(maxTokens)),
    messages: [{ role: "user", content: prompt }],
  };
  if (model === "claude-opus-5-6") requestBody.output_config = { effort: "medium" };

  let response: Response;
  try {
    response = await anthropicFetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(240_000),
    });
  } catch (error) {
    throw new Error(`電影呼應模型呼叫失敗：${safeError(error)}`);
  }

  const raw = await response.text();
  if (!response.ok) throw new Error(`電影呼應模型 HTTP ${response.status}：${safeError(raw)}`);
  let payload: { content?: Array<{ type?: string; text?: string }>; stop_reason?: string | null; usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number } };
  try { payload = JSON.parse(raw) as typeof payload; } catch { throw new Error("電影呼應模型回覆不是 JSON"); }
  const text = payload.content?.filter((part) => part.type === "text").map((part) => part.text || "").join("").trim() || "";
  const inputTokens = Number.isFinite(payload.usage?.input_tokens) ? Number(payload.usage?.input_tokens) : null;
  const outputTokens = Number.isFinite(payload.usage?.output_tokens) ? Number(payload.usage?.output_tokens) : null;
  const cacheCreationInputTokens = Number.isFinite(payload.usage?.cache_creation_input_tokens) ? Number(payload.usage?.cache_creation_input_tokens) : null;
  const cacheReadInputTokens = Number.isFinite(payload.usage?.cache_read_input_tokens) ? Number(payload.usage?.cache_read_input_tokens) : null;
  const stopReason = payload.stop_reason || null;
  const usage: MovieEchoUsage = {
    provider: "anthropic", model, inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens,
    estimatedCostUsd: estimateMovieEchoCost(model, { inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens }),
    succeeded: Boolean(text) && stopReason !== "max_tokens" && stopReason !== "refusal",
    purpose, stopReason,
  };
  onUsage?.(usage);
  if (stopReason === "max_tokens") throw new Error("電影呼應模型輸出被截斷（已達 token 上限）");
  if (stopReason === "refusal") throw new Error("電影呼應模型拒絕這一步請求");
  if (!text) throw new Error("電影呼應模型回傳空內容");
  return { text, usage };
}
