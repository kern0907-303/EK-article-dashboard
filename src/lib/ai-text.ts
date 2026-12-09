import "server-only";
import { getAIConfig, resolveProvider } from "@/lib/ai-provider";

type ProviderName = "openai" | "anthropic" | "gemini";

function safeProviderError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已遮蔽]")
    .replace(/AIzaSy[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
    .replace(/Bearer\s+\S+/giu, "Bearer [已遮蔽]")
    .replace(/[\r\n\t]+/gu, " ")
    .slice(0, 240);
}

async function requestText(provider: ProviderName, prompt: string): Promise<string> {
  const config = getAIConfig();
  const model = provider === "openai" ? config.model || "gpt-5.4-mini"
    : provider === "anthropic" ? config.anthropicModel || "claude-sonnet-4-6"
    : config.geminiModel || "gemini-flash-latest";
  let response: Response;
  if (provider === "openai") {
    if (!config.apiKey) throw new Error("OpenAI 金鑰未設定");
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" }, max_completion_tokens: 1200 }),
      signal: AbortSignal.timeout(75_000),
    });
  } else if (provider === "anthropic") {
    if (!config.anthropicApiKey) throw new Error("Anthropic 金鑰未設定");
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": config.anthropicApiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 1200, messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(75_000),
    });
  } else {
    if (!config.geminiApiKey) throw new Error("Gemini 金鑰未設定");
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(config.geminiApiKey);
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", maxOutputTokens: 1200 } }),
      signal: AbortSignal.timeout(75_000),
    });
  }
  if (!response.ok) throw new Error("AI " + provider + " HTTP " + response.status + ": " + safeProviderError(await response.text()));
  const payload = await response.json() as any;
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
