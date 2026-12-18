import { anthropicFor } from "./anthropic-cache";
const anthropicFetch = anthropicFor("src/lib/social-image-server.ts");
// Instagram 配圖：依文章內容產生情境圖（圖上不放字），裁成 4:5、轉 JPEG，上傳到 Supabase 公開儲存桶。
// 只在伺服器端使用；密鑰都來自環境變數，不會送到瀏覽器。

import { getSupabaseEnv } from "@/lib/publish-queue";

export const IMAGE_BUCKET = "social-images";
const OUTPUT_WIDTH = 1080;
const OUTPUT_HEIGHT = 1350; // 4:5，Instagram 動態接受的比例範圍內

export type BrandKey = "abl" | "nas" | "i8";

const BRAND_STYLE: Record<BrandKey, string> = {
  i8: "calm modern business atmosphere, clean composition, soft natural light, muted blue and warm gray tones",
  nas: "warm gentle atmosphere about self-understanding, soft golden light, quiet and hopeful, earthy warm tones",
  abl: "serene and peaceful atmosphere about rest and inner balance, soft diffused light, calm teal and soft lavender tones",
};

/** 公開網址的前綴，發文時用來確認圖片是我們自己存的 */
export function publicImagePrefix(): string | null {
  const env = getSupabaseEnv();
  if (!env) return null;
  return `${env.url.replace(/\/$/, "")}/storage/v1/object/public/${IMAGE_BUCKET}/`;
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 請文字模型把文章濃縮成一段英文生圖描述（圖上不得有文字） */
export async function buildImagePrompt(article: string, brand: BrandKey): Promise<string> {
  const instruction =
    "You write prompts for an image generator. Read the article (Traditional Chinese) and describe ONE evocative scene or " +
    "visual metaphor that fits its core feeling, in English, 2 to 4 sentences. Rules: no text, no letters, no numbers, no logos, " +
    "no watermarks in the image; avoid close-up faces; no religious or medical symbols; no before/after imagery. " +
    `Style: ${BRAND_STYLE[brand]}. Photographic or soft illustration look. Output only the prompt.`;
  const body = cleanText(article).slice(0, 3000);

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) {
    const res = await anthropicFetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
        max_tokens: 400,
        system: instruction,
        messages: [{ role: "user", content: body }],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { content?: { type: string; text?: string }[] };
      const text = (json.content || []).filter((c) => c.type === "text").map((c) => c.text || "").join("").trim();
      if (text) return text;
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) throw new Error("沒有可用的文字模型密鑰（ANTHROPIC_API_KEY 或 OPENAI_API_KEY），無法產生配圖描述");
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: body },
      ],
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`產生配圖描述失敗（${res.status}）`);
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = (json.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new Error("產生配圖描述失敗：模型沒有回傳內容");
  return text;
}

async function requestImage(model: string, prompt: string, size = "1024x1536"): Promise<Buffer> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("後台沒有設定 OPENAI_API_KEY，無法生成圖片");
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt, size, quality: "medium", n: 1 }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    let detail = "";
    try {
      const j = (await res.json()) as { error?: { message?: string } };
      detail = j.error?.message || "";
    } catch {
      // 非 JSON 回應，維持空字串
    }
    throw new Error(`圖片服務回應 ${res.status}${detail ? "：" + detail.slice(0, 160) : ""}`);
  }
  const json = (await res.json()) as { data?: { b64_json?: string }[] };
  const b64 = json.data?.[0]?.b64_json;
  if (!b64) throw new Error("圖片服務沒有回傳圖片內容");
  return Buffer.from(b64, "base64");
}

/** 先用設定的模型，失敗再退回 gpt-image-1 一次 */
export async function generateImageBuffer(prompt: string, size = "1024x1536"): Promise<{ buffer: Buffer; model: string }> {
  const primary = process.env.IMAGE_MODEL || "gpt-image-2.5-flare";
  try {
    return { buffer: await requestImage(primary, prompt, size), model: primary };
  } catch (first) {
    if (primary === "gpt-image-1") throw first;
    try {
      return { buffer: await requestImage("gpt-image-1", prompt, size), model: "gpt-image-1" };
    } catch {
      throw first;
    }
  }
}

/** 置中裁成 4:5 並轉成 JPEG（Instagram 只接受 JPEG） */
export async function toInstagramJpeg(input: Buffer): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp(input)
    .resize(OUTPUT_WIDTH, OUTPUT_HEIGHT, { fit: "cover", position: "centre" })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}

async function ensureBucket(url: string, key: string): Promise<void> {
  const res = await fetch(`${url}/storage/v1/bucket`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ id: IMAGE_BUCKET, name: IMAGE_BUCKET, public: true, file_size_limit: 8_000_000, allowed_mime_types: ["image/jpeg"] }),
    signal: AbortSignal.timeout(20_000),
  });
  // 已存在會回 400 或 409，不算錯
  if (!res.ok && res.status !== 400 && res.status !== 409) {
    throw new Error(`建立圖片儲存桶失敗（${res.status}）`);
  }
}

/** 上傳 JPEG，回傳公開網址 */
export async function uploadPublicJpeg(buffer: Buffer, brand: BrandKey | string): Promise<string> {
  const env = getSupabaseEnv();
  if (!env) throw new Error("後台沒有設定 Supabase 連線資訊，無法存放圖片");
  const base = env.url.replace(/\/$/, "");
  await ensureBucket(base, env.key);
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `${brand}/${stamp}-${rand}.jpg`;
  const res = await fetch(`${base}/storage/v1/object/${IMAGE_BUCKET}/${path}`, {
    method: "POST",
    headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, "Content-Type": "image/jpeg", "x-upsert": "false" },
    body: new Uint8Array(buffer),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`上傳圖片失敗（${res.status}）`);
  return `${base}/storage/v1/object/public/${IMAGE_BUCKET}/${path}`;
}


/**
 * 通用文字模型呼叫，給輪播文字濃縮等用途。
 *
 * 2026-10-31：Anthropic 沒額度那段時間，衍生稿改寫連續失敗退回機械式截斷。
 * 原因是這支只有 Anthropic 與 OpenAI 兩家、沒有 Gemini，而且 Anthropic 失敗
 * 被安靜吞掉查不到原因。改成三家依序，每一家失敗都留下紀錄。
 */
export async function completeText(system: string, user: string, maxTokens = 900, timeoutMs = 60_000): Promise<string> {
  const failures: string[] = [];

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) {
    try {
      const res = await anthropicFetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6", max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const json = (await res.json()) as { content?: { type: string; text?: string }[]; stop_reason?: string };
        const text = (json.content || []).filter((c) => c.type === "text").map((c) => c.text || "").join("").trim();
        // 被 max_tokens 切斷的內容是半截的，拿去解析一定失敗，不如換下一家
        if (text && json.stop_reason !== "max_tokens") return text;
        failures.push(json.stop_reason === "max_tokens" ? "anthropic 回傳被 max_tokens 截斷" : "anthropic 回傳空內容");
      } else {
        failures.push(`anthropic HTTP ${res.status}：${(await res.text()).slice(0, 120)}`);
      }
    } catch (error) {
      failures.push(`anthropic ${error instanceof Error ? error.message.slice(0, 120) : "呼叫失敗"}`);
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY;
  if (openaiKey) {
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-5.4-mini", messages: [{ role: "system", content: system }, { role: "user", content: user }], max_completion_tokens: maxTokens }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const json = (await res.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
        const text = (json.choices?.[0]?.message?.content || "").trim();
        if (text && json.choices?.[0]?.finish_reason !== "length") return text;
        failures.push(json.choices?.[0]?.finish_reason === "length" ? "openai 回傳被長度上限截斷" : "openai 回傳空內容");
      } else {
        failures.push(`openai HTTP ${res.status}：${(await res.text()).slice(0, 120)}`);
      }
    } catch (error) {
      failures.push(`openai ${error instanceof Error ? error.message.slice(0, 120) : "呼叫失敗"}`);
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { maxOutputTokens: maxTokens } }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] };
        const candidate = json.candidates?.[0];
        const text = (candidate?.content?.parts || []).map((part) => part.text || "").join("").trim();
        if (text && candidate?.finishReason !== "MAX_TOKENS") return text;
        failures.push(candidate?.finishReason === "MAX_TOKENS" ? "gemini 回傳被 maxOutputTokens 截斷" : "gemini 回傳空內容");
      } else {
        failures.push(`gemini HTTP ${res.status}：${(await res.text()).slice(0, 120)}`);
      }
    } catch (error) {
      failures.push(`gemini ${error instanceof Error ? error.message.slice(0, 120) : "呼叫失敗"}`);
    }
  }

  if (!failures.length) throw new Error("沒有可用的文字模型密鑰（ANTHROPIC_API_KEY、OPENAI_API_KEY 或 GEMINI_API_KEY）");
  const detail = failures.join("；").slice(0, 300);
  console.warn("[completeText] 三家都沒成功：", detail);
  throw new Error(`文字模型都沒成功。${detail}`);
}

export type JsonCompletionSchema = Record<string, unknown> & {
  /** 呼叫各家模型後的應用層驗證；不會送進供應商 API。 */
  validate?: (value: unknown) => void;
};

export type JsonCompletionFailure = {
  provider: "anthropic" | "openai" | "gemini";
  reason: string;
  rawPreview?: string;
};

export type JsonCompletionTimeouts = {
  anthropic?: number;
  openai?: number;
  gemini?: number;
  /** 所有供應商合計的硬上限。 */
  total?: number;
};

export class JsonCompletionError extends Error {
  readonly failures: JsonCompletionFailure[];
  readonly kind: "call" | "format";

  constructor(failures: JsonCompletionFailure[], kind: "call" | "format") {
    const detail = failures.map((failure) => `${failure.provider}: ${failure.reason}`).join("；");
    super(detail ? `JSON 模型輸出失敗：${detail}` : "JSON 模型輸出失敗");
    this.name = "JsonCompletionError";
    this.failures = failures;
    this.kind = kind;
  }
}

function maskModelSecrets(value: string): string {
  let masked = value;
  for (const secret of [process.env.ANTHROPIC_API_KEY, process.env.OPENAI_API_KEY, process.env.GEMINI_API_KEY]) {
    if (secret) masked = masked.replaceAll(secret, "[REDACTED]");
  }
  return masked;
}

function diagnosticError(error: unknown): string {
  return maskModelSecrets(error instanceof Error ? error.message : String(error || "呼叫失敗")).replace(/\s+/g, " ").slice(0, 300);
}

function diagnosticBody(body: string): string {
  return maskModelSecrets(body).replace(/\s+/g, " ").slice(0, 300);
}

function apiSchema(schema: JsonCompletionSchema): Record<string, unknown> {
  const serializable = { ...schema };
  delete serializable.validate;
  return serializable;
}

function geminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const type = typeof schema.type === "string" ? schema.type.toUpperCase() : undefined;
  const output: Record<string, unknown> = {};
  if (type) output.type = type;
  if (schema.description) output.description = schema.description;
  if (schema.enum) output.enum = schema.enum;
  if (schema.required) output.required = schema.required;
  if (schema.properties && typeof schema.properties === "object") {
    output.properties = Object.fromEntries(
      Object.entries(schema.properties as Record<string, unknown>).map(([key, value]) => [key, geminiSchema(value as Record<string, unknown>)]),
    );
  }
  if (schema.items && typeof schema.items === "object") output.items = geminiSchema(schema.items as Record<string, unknown>);
  return output;
}

function parseJsonText(raw: string): unknown {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("找不到 JSON 物件");
  const candidate = raw.slice(start, end + 1);
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    // 模型有時會在正文直接寫半形雙引號。只在字串內、且下一個字元不是 JSON 結構符號時補跳脫。
    let repaired = "";
    let inString = false;
    let escaped = false;
    for (let index = 0; index < candidate.length; index += 1) {
      const char = candidate[index];
      if (char === "\\" && inString && !escaped) {
        escaped = true;
        repaired += char;
        continue;
      }
      if (char === '"' && !escaped) {
        if (!inString) {
          inString = true;
          repaired += char;
        } else {
          const next = candidate.slice(index + 1).match(/\S/)?.[0] || "";
          if (next && ![",", "}", "]", ":"].includes(next)) repaired += '\\"';
          else {
            inString = false;
            repaired += char;
          }
        }
      } else repaired += char;
      escaped = false;
    }
    return JSON.parse(repaired) as unknown;
  }
}

function parseProviderJson(value: unknown): unknown {
  if (typeof value === "string") return parseJsonText(value);
  if (value && typeof value === "object") return value;
  throw new Error("模型沒有回傳 JSON 物件");
}

/**
 * 取得結構化 JSON。每家模型只嘗試一次，回傳或驗證失敗就換下一家。
 * 這支是給需要 JSON 的新流程使用；既有 completeText 保持原本行為。
 */
export async function completeJson(
  system: string,
  user: string,
  schema: JsonCompletionSchema,
  maxTokens = 900,
  timeoutMs: number | JsonCompletionTimeouts = 60_000,
): Promise<unknown> {
  const failures: JsonCompletionFailure[] = [];
  const serializableSchema = apiSchema(schema);
  const timeoutConfig: Required<JsonCompletionTimeouts> = typeof timeoutMs === "number"
    ? { anthropic: timeoutMs, openai: timeoutMs, gemini: timeoutMs, total: timeoutMs * 3 }
    : { anthropic: timeoutMs.anthropic ?? 60_000, openai: timeoutMs.openai ?? 60_000, gemini: timeoutMs.gemini ?? 60_000, total: timeoutMs.total ?? 240_000 };
  const startedAt = Date.now();
  const providerTimeout = (provider: JsonCompletionFailure["provider"]): number => {
    const remaining = timeoutConfig.total - (Date.now() - startedAt);
    return Math.max(1, Math.min(timeoutConfig[provider], remaining));
  };

  const accept = (provider: JsonCompletionFailure["provider"], value: unknown): unknown => {
    try {
      const parsed = parseProviderJson(value);
      schema.validate?.(parsed);
      return parsed;
    } catch (error) {
      failures.push({ provider, reason: diagnosticError(error), rawPreview: diagnosticBody(typeof value === "string" ? value : JSON.stringify(value)) || "(空回傳)" });
      throw error;
    }
  };

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (!anthropicKey) failures.push({ provider: "anthropic", reason: "未設定 ANTHROPIC_API_KEY" });
  else {
    try {
      const res = await anthropicFetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
          max_tokens: maxTokens,
          system,
          messages: [{ role: "user", content: user }],
          tools: [{ name: "write_article", description: "輸出一篇和頻共振服務號文章", input_schema: serializableSchema }],
          tool_choice: { type: "tool", name: "write_article" },
        }),
        signal: AbortSignal.timeout(providerTimeout("anthropic")),
      });
      if (!res.ok) failures.push({ provider: "anthropic", reason: `HTTP ${res.status}：${diagnosticBody(await res.text())}` });
      else {
        const json = (await res.json()) as { content?: Array<{ type?: string; text?: string; input?: unknown }>; stop_reason?: string };
        if (json.stop_reason === "max_tokens") failures.push({ provider: "anthropic", reason: "回傳被 max_tokens 截斷", rawPreview: diagnosticBody(JSON.stringify(json.content || [])) });
        else {
          const tool = (json.content || []).find((item) => item.type === "tool_use" && item.input !== undefined);
          const text = (json.content || []).filter((item) => item.type === "text").map((item) => item.text || "").join("");
          if (!tool && !text) failures.push({ provider: "anthropic", reason: "沒有 tool_use 或文字內容", rawPreview: diagnosticBody(JSON.stringify(json.content || [])) });
          else {
            try { return accept("anthropic", tool ? tool.input : text); }
            catch { /* 驗證失敗，換下一家 */ }
          }
        }
      }
    } catch (error) {
      failures.push({ provider: "anthropic", reason: diagnosticError(error) });
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) failures.push({ provider: "openai", reason: "未設定 OPENAI_API_KEY" });
  else {
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          max_completion_tokens: maxTokens,
          response_format: { type: "json_schema", json_schema: { name: "write_article", schema: serializableSchema, strict: true } },
        }),
        signal: AbortSignal.timeout(providerTimeout("openai")),
      });
      if (!res.ok) failures.push({ provider: "openai", reason: `HTTP ${res.status}：${diagnosticBody(await res.text())}` });
      else {
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> }; finish_reason?: string }> };
        const choice = json.choices?.[0];
        const content = Array.isArray(choice?.message?.content) ? choice.message.content.map((part) => part.text || "").join("") : choice?.message?.content || "";
        if (choice?.finish_reason === "length") failures.push({ provider: "openai", reason: "回傳被長度上限截斷", rawPreview: diagnosticBody(content) });
        else {
          try { return accept("openai", content); }
          catch { /* 驗證失敗，換下一家 */ }
        }
      }
    } catch (error) {
      failures.push({ provider: "openai", reason: diagnosticError(error) });
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) failures.push({ provider: "gemini", reason: "未設定 GEMINI_API_KEY" });
  else {
    try {
      const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: maxTokens, responseMimeType: "application/json", responseSchema: geminiSchema(serializableSchema) },
        }),
        signal: AbortSignal.timeout(providerTimeout("gemini")),
      });
      if (!res.ok) failures.push({ provider: "gemini", reason: `HTTP ${res.status}：${diagnosticBody(await res.text())}` });
      else {
        const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }> };
        const candidate = json.candidates?.[0];
        const content = (candidate?.content?.parts || []).map((part) => part.text || "").join("");
        if (candidate?.finishReason === "MAX_TOKENS") failures.push({ provider: "gemini", reason: "回傳被 maxOutputTokens 截斷", rawPreview: diagnosticBody(content) });
        else {
          try { return accept("gemini", content); }
          catch { /* 驗證失敗，沒有下一家可換 */ }
        }
      }
    } catch (error) {
      failures.push({ provider: "gemini", reason: diagnosticError(error) });
    }
  }

  throw new JsonCompletionError(failures, failures.some((failure) => Boolean(failure.rawPreview)) ? "format" : "call");
}
