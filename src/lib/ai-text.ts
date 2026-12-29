import { anthropicFor } from "./anthropic-cache";
const anthropicFetch = anthropicFor("src/lib/ai-text.ts");
import "server-only";
import { getAIConfig, resolveProvider } from "@/lib/ai-provider";

type ProviderName = "openai" | "anthropic" | "gemini";

export type TextModelSystemBlock = {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral"; ttl?: "1h" };
};
export type TextModelSystem = string | TextModelSystemBlock[];

export interface TextModelCallUsage {
  provider: ProviderName;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  estimatedCostUsd: number | null;
  succeeded: boolean;
  error?: string;
}

export class MeteredTextModelError extends Error {
  calls: TextModelCallUsage[];
  constructor(message: string, calls: TextModelCallUsage[]) {
    super(message);
    this.name = "MeteredTextModelError";
    this.calls = calls;
  }
}

function modelFor(provider: ProviderName, config: ReturnType<typeof getAIConfig>): string {
  return provider === "openai" ? config.model || "gpt-5.4-mini"
    : provider === "anthropic" ? config.anthropicModel || "claude-sonnet-4-6"
    : config.geminiModel || "gemini-flash-latest";
}

function usageFromPayload(provider: ProviderName, model: string, payload: any): TextModelCallUsage {
  const usage = provider === "openai" ? payload.usage
    : provider === "anthropic" ? payload.usage
    : payload.usageMetadata;
  const inputTokens = Number(provider === "openai" ? usage?.prompt_tokens
    : provider === "anthropic" ? usage?.input_tokens
    : usage?.promptTokenCount);
  const outputTokens = Number(provider === "openai" ? usage?.completion_tokens
    : provider === "anthropic" ? usage?.output_tokens
    : usage?.candidatesTokenCount);
  const cacheWrite = provider === "anthropic" ? Number(usage?.cache_creation_input_tokens || 0) : 0;
  const cacheRead = provider === "anthropic" ? Number(usage?.cache_read_input_tokens || 0)
    : provider === "openai" ? Number(usage?.prompt_tokens_details?.cached_tokens || 0) : 0;
  const hasUsage = Number.isFinite(inputTokens) && Number.isFinite(outputTokens);
  // Standard text API rates per million tokens. Unknown model aliases remain unpriced.
  // https://platform.claude.com/docs/en/about-claude/pricing
  // https://developers.openai.com/api/docs/models/gpt-5.4-mini
  const rates = provider === "anthropic" && model === "claude-sonnet-4-6" ? { input: 3, output: 15, cached: 0.3, write: 3.75 }
    : provider === "openai" && /^gpt-5\.4-mini(?:-2026-03-17)?$/.test(model) ? { input: 0.75, output: 4.5, cached: 0.075, write: 0 } : null;
  const inputCost = rates ? provider === "anthropic"
    ? inputTokens * rates.input + cacheWrite * rates.write + cacheRead * rates.cached
    : Math.max(0, inputTokens - cacheRead) * rates.input + cacheRead * rates.cached : null;
  return {
    provider, model,
    inputTokens: hasUsage ? inputTokens + cacheWrite + (provider === "anthropic" ? cacheRead : 0) : null,
    ...(provider === "anthropic" ? { cacheCreationInputTokens: cacheWrite, cacheReadInputTokens: cacheRead }
      : provider === "openai" ? { cacheReadInputTokens: cacheRead } : {}),
    outputTokens: hasUsage ? outputTokens : null,
    estimatedCostUsd: hasUsage && rates && inputCost !== null ? Number(((inputCost + outputTokens * rates.output) / 1_000_000).toFixed(8)) : null,
    succeeded: true,
  };
}

function safeProviderError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已遮蔽]")
    .replace(/AIzaSy[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
    .replace(/Bearer\s+\S+/giu, "Bearer [已遮蔽]")
    .replace(/[\r\n\t]+/gu, " ")
    .slice(0, 240);
}

function systemText(system: TextModelSystem): string {
  return typeof system === "string" ? system : system.map((block) => block.text).join("\n");
}

async function requestText(provider: ProviderName, prompt: string, onUsage?: (usage: TextModelCallUsage) => void, maxTokens = 1200, system?: TextModelSystem): Promise<string> {
  const config = getAIConfig();
  const model = modelFor(provider, config);
  const outputLimit = Math.max(1, Math.floor(maxTokens));
  let response: Response;
  if (provider === "openai") {
    if (!config.apiKey) throw new Error("OpenAI 金鑰未設定");
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
      body: JSON.stringify({ model, messages: [...(system ? [{ role: "system", content: systemText(system) }] : []), { role: "user", content: prompt }], response_format: { type: "json_object" }, max_completion_tokens: outputLimit }),
      signal: AbortSignal.timeout(75_000),
    });
  } else if (provider === "anthropic") {
    if (!config.anthropicApiKey) throw new Error("Anthropic 金鑰未設定");
    response = await anthropicFetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": config.anthropicApiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: outputLimit, ...(system ? { system } : {}), messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(75_000),
    });
  } else {
    if (!config.geminiApiKey) throw new Error("Gemini 金鑰未設定");
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(config.geminiApiKey);
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: systemText(system) }] } } : {}), contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", maxOutputTokens: outputLimit } }),
      signal: AbortSignal.timeout(75_000),
    });
  }
  if (!response.ok) throw new Error("AI " + provider + " HTTP " + response.status + ": " + safeProviderError(await response.text()));
  const payload = await response.json() as any;
  onUsage?.(usageFromPayload(provider, model, payload));
  const text = provider === "openai" ? payload.choices?.[0]?.message?.content
    : provider === "anthropic" ? payload.content?.find((part: any) => part.type === "text")?.text
    : payload.candidates?.[0]?.content?.parts?.map((part: any) => part.text || "").join("");
  if (!String(text || "").trim()) throw new Error("AI " + provider + " 回傳空內容");
  return String(text);
}

/** 直接呼叫一個指定文字模型，供單次內容審稿與 Threads 短文流程使用。 */
export async function callConfiguredTextModel(prompt: string, providerOverride?: string): Promise<string> {
  const config = getAIConfig();
  const wanted = resolveProvider(config, providerOverride);
  const preferred = (["openai", "anthropic", "gemini"] as string[]).includes(wanted) ? wanted as ProviderName : "anthropic";
  const order: ProviderName[] = [preferred, ...(["anthropic", "openai", "gemini"] as ProviderName[]).filter((provider) => provider !== preferred)];
  const hasKey = (provider: ProviderName) => provider === "openai" ? !!config.apiKey : provider === "anthropic" ? !!config.anthropicApiKey : !!config.geminiApiKey;
  const failures: string[] = [];
  for (const provider of order.filter(hasKey)) {
    try {
      return await requestText(provider, prompt);
    } catch (error) {
      failures.push(provider + ": " + safeProviderError(error));
    }
  }
  throw new Error(failures.length ? failures.join("；") : "沒有可用的文字模型金鑰");
}

/** Call only the selected provider once; used where the workflow contract requires one review call. */
export async function callConfiguredTextModelOnce(prompt: string, providerOverride?: string): Promise<string> {
  const config = getAIConfig();
  const provider = resolveProvider(config, providerOverride);
  if (!(provider === "openai" || provider === "anthropic" || provider === "gemini")) {
    throw new Error("審稿模型供應商設定無效");
  }
  return requestText(provider, prompt);
}

/** Calls the selected provider with usage metadata for auditable content-revision costs. */
export async function callConfiguredTextModelWithUsage(prompt: string, providerOverride?: string, system?: TextModelSystem): Promise<{ text: string; calls: TextModelCallUsage[] }> {
  const config = getAIConfig();
  const wanted = resolveProvider(config, providerOverride);
  const preferred = (["openai", "anthropic", "gemini"] as string[]).includes(wanted) ? wanted as ProviderName : "anthropic";
  const order: ProviderName[] = [preferred, ...(["anthropic", "openai", "gemini"] as ProviderName[]).filter((provider) => provider !== preferred)];
  const hasKey = (provider: ProviderName) => provider === "openai" ? !!config.apiKey : provider === "anthropic" ? !!config.anthropicApiKey : !!config.geminiApiKey;
  const calls: TextModelCallUsage[] = [];
  const failures: string[] = [];
  for (const provider of order.filter(hasKey)) {
    let usage: TextModelCallUsage | undefined;
    try {
      const text = await requestText(provider, prompt, (value) => { usage = value; }, 1200, system);
      calls.push(usage || { provider, model: modelFor(provider, config), inputTokens: null, outputTokens: null, estimatedCostUsd: null, succeeded: true });
      return { text, calls };
    } catch (error) {
      const message = safeProviderError(error);
      calls.push(usage ? { ...usage, succeeded: false, error: message } : {
        provider, model: modelFor(provider, config), inputTokens: null, outputTokens: null, estimatedCostUsd: null, succeeded: false, error: message,
      });
      failures.push(provider + ": " + message);
    }
  }
  throw new MeteredTextModelError(failures.length ? failures.join("；") : "沒有可用的文字模型金鑰", calls);
}

/** Calls only the selected review provider once and retains its token usage. */
export async function callConfiguredTextModelOnceWithUsage(prompt: string, providerOverride?: string, system?: TextModelSystem): Promise<{ text: string; calls: TextModelCallUsage[] }> {
  const config = getAIConfig();
  const provider = resolveProvider(config, providerOverride);
  if (!(provider === "openai" || provider === "anthropic" || provider === "gemini")) {
    throw new MeteredTextModelError("審稿模型供應商設定無效", []);
  }
  const calls: TextModelCallUsage[] = [];
  let usage: TextModelCallUsage | undefined;
  try {
    const text = await requestText(provider, prompt, (value) => { usage = value; }, 1200, system);
    calls.push(usage || { provider, model: modelFor(provider, config), inputTokens: null, outputTokens: null, estimatedCostUsd: null, succeeded: true });
    return { text, calls };
  } catch (error) {
    calls.push(usage ? { ...usage, succeeded: false, error: safeProviderError(error) } : {
      provider, model: modelFor(provider, config), inputTokens: null, outputTokens: null, estimatedCostUsd: null, succeeded: false, error: safeProviderError(error),
    });
    throw new MeteredTextModelError(safeProviderError(error), calls);
  }
}

/**
 * 故事稿的重寫／逐句修正專用路由：只允許 OpenAI 優先、Gemini 備援。
 * 這條路徑刻意不把 Anthropic 放進候選，避免修正時又回到初稿模型。
 */
export function parseStoryRevisionContent(value: unknown): string {
  const raw = String(value || "").trim();
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("故事稿重寫回覆不是完整 JSON");
  let parsed: Record<string, unknown>;
  try {
    const value = JSON.parse(raw.slice(first, last + 1));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON 不是物件");
    parsed = value as Record<string, unknown>;
  } catch {
    throw new Error("故事稿重寫回覆 JSON 解析失敗");
  }
  const text = parsed.social_copy ?? parsed.replacement;
  if (typeof text !== "string" || !text.trim()) throw new Error("故事稿重寫回覆缺少內容");
  return text.trim();
}

export async function callStoryRevisionText(prompt: string, maxTokens = 1200, preferredProvider?: "openai" | "anthropic" | "gemini"): Promise<{ text: string; provider: "openai" | "anthropic" | "gemini" }> {
  const config = getAIConfig();
  const providers: Array<"openai" | "anthropic" | "gemini"> = preferredProvider
    ? [preferredProvider, ...(["openai", "gemini"] as const).filter((item) => item !== preferredProvider)]
    : ["openai", "gemini"];
  const failures: string[] = [];
  for (const provider of providers) {
    const hasKey = provider === "openai" ? Boolean(config.apiKey) : Boolean(config.geminiApiKey);
    if (!hasKey) continue;
    try {
      return { text: await requestText(provider, prompt, undefined, maxTokens), provider };
    } catch (error) {
      failures.push(`${provider}: ${safeProviderError(error)}`);
    }
  }
  throw new Error(failures.length ? failures.join("；") : "沒有可用的 OpenAI／Gemini 修正模型");
}
