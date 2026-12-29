import { anthropicFor } from "@/lib/anthropic-cache";
import { getAIConfig } from "@/lib/ai-provider";

const anthropicFetch = anthropicFor("special-writing/movie-echo");

export interface MovieEchoUsage {
  provider: "anthropic";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  succeeded: boolean;
  purpose: "draft" | "audit" | "rewrite";
}

export interface MovieEchoModelResult { text: string; usage: MovieEchoUsage }

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
    .replace(/Bearer\s+\S+/giu, "Bearer [已遮蔽]")
    .replace(/[\r\n\t]+/gu, " ")
    .slice(0, 240);
}

export async function callMovieEchoModel(prompt: string, purpose: MovieEchoUsage["purpose"], maxTokens: number, onUsage?: (usage: MovieEchoUsage) => void): Promise<MovieEchoModelResult> {
  const config = getAIConfig();
  if (!config.anthropicApiKey) throw new Error("Anthropic 金鑰未設定");
  const model = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";
  let response: Response;
  try {
    response = await anthropicFetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": config.anthropicApiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: Math.max(1, Math.floor(maxTokens)), messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    throw new Error(`電影呼應模型呼叫失敗：${safeError(error)}`);
  }
  if (!response.ok) throw new Error(`電影呼應模型 HTTP ${response.status}`);
  const payload = await response.json() as { content?: Array<{ type?: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
  const text = payload.content?.filter((part) => part.type === "text").map((part) => part.text || "").join("").trim() || "";
  const inputTokens = Number.isFinite(payload.usage?.input_tokens) ? Number(payload.usage?.input_tokens) : null;
  const outputTokens = Number.isFinite(payload.usage?.output_tokens) ? Number(payload.usage?.output_tokens) : null;
  const usage: MovieEchoUsage = {
    provider: "anthropic", model, inputTokens, outputTokens,
    estimatedCostUsd: inputTokens !== null && outputTokens !== null ? Number(((inputTokens * 3 + outputTokens * 15) / 1_000_000).toFixed(8)) : null,
    succeeded: Boolean(text), purpose,
  };
  onUsage?.(usage);
  if (!text) throw new Error("電影呼應模型回傳空內容");
  return { text, usage };
}
