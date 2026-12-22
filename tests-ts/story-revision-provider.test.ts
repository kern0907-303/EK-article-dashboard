import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { callStoryRevisionText } from "../src/lib/ai-text";

const envKeys = ["OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"] as const;
const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
const calls: string[] = [];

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
