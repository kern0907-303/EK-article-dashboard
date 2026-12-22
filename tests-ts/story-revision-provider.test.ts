import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { callStoryRevisionText, parseStoryRevisionContent } from "../src/lib/ai-text";

const envKeys = ["OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"] as const;
const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
const calls: string[] = [];
const requestBodies: unknown[] = [];

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

(async () => {
  try {
    process.env.OPENAI_API_KEY = "sk-test-only";
    process.env.GEMINI_API_KEY = "AIzaSy-test-only";
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-only";
    calls.length = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url.includes("api.openai.com") ? "openai" : url.includes("generativelanguage.googleapis.com") ? "gemini" : "anthropic");
      return response({ choices: [{ message: { content: JSON.stringify({ replacement: "具體改寫句" }) } }] });
    }) as typeof fetch;
    const openai = await callStoryRevisionText('{"replacement":"請改這一句"}');
    assert.equal(openai.provider, "openai");
    assert.deepEqual(calls, ["openai"], "OpenAI 成功時修正不應呼叫 Gemini 或 Anthropic");

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url.includes("api.openai.com") ? "openai" : url.includes("generativelanguage.googleapis.com") ? "gemini" : "anthropic");
      requestBodies.push(JSON.parse(String(init?.body || "{}")));
      return response({ choices: [{ message: { content: JSON.stringify({ social_copy: "完整故事稿" }) } }] });
    }) as typeof fetch;
    await callStoryRevisionText("整篇故事稿", 4000);
    assert.equal((requestBodies.at(-1) as { max_completion_tokens?: number }).max_completion_tokens, 4000, "整篇故事重寫要提高輸出上限");

    calls.length = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url.includes("api.openai.com") ? "openai" : url.includes("generativelanguage.googleapis.com") ? "gemini" : "anthropic");
      if (url.includes("api.openai.com")) return response({ error: { message: "temporary" } }, 503);
      return response({ candidates: [{ content: { parts: [{ text: JSON.stringify({ replacement: "Gemini 改寫句" }) }] } }] });
    }) as typeof fetch;
    const fallback = await callStoryRevisionText('{"replacement":"請改這一句"}');
    assert.equal(fallback.provider, "gemini");
    assert.deepEqual(calls, ["openai", "gemini"], "OpenAI 失敗只退 Gemini，不可落到 Anthropic");

    calls.length = 0;
    globalThis.fetch = (async () => response({ choices: [{ message: { content: '{"social_copy":"截斷到一半的故事正文' } }] })) as typeof fetch;
    const truncated = await callStoryRevisionText("整篇故事稿", 4000);
    assert.throws(() => parseStoryRevisionContent(truncated.text), /JSON/, "截斷 JSON 不可被當成正文使用");
    assert.notEqual(truncated.text, "截斷到一半的故事正文", "測試回覆本身仍是原始 JSON 字串，必須先通過解析才能交給正文");
    const generateSource = readFileSync("src/lib/auto-generate.ts", "utf8");
    assert.ok(generateSource.includes("parseStoryRevisionContent(revised.text)"), "整篇故事重寫必須先驗證 JSON 再取正文");
    assert.doesNotMatch(generateSource, /String\(parsed\?\.social_copy\s*\|\|\s*parsed\?\.replacement\s*\|\|\s*revised\.text\)/u, "解析失敗不可把原始 JSON 字串當成正文");

    const sentenceRepairSource = readFileSync("src/lib/sentence-repair.ts", "utf8");
    assert.doesNotMatch(sentenceRepairSource, /callAnthropic|preferredProvider\s*:\s*["']anthropic/u);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
  console.log("story revision provider tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
