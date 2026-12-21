import assert from "node:assert/strict";
import { callErickCOO } from "../src/lib/ai-provider";

const envKeys = ["OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "AI_PROVIDER"] as const;
const priorEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const priorFetch = globalThis.fetch;
const calls: string[] = [];

(async () => {
try {
  process.env.OPENAI_API_KEY = "sk-test-only";
  process.env.GEMINI_API_KEY = "AIzaSy-test-only";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-only";
  process.env.AI_PROVIDER = "openai";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url.includes("api.openai.com") ? "openai" : url.includes("generativelanguage.googleapis.com") ? "gemini" : "anthropic");
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ social_copy: "修改後的測試稿" }) }, finish_reason: "stop" }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  const result = await callErickCOO(
    [],
    "Erick 個人品牌",
    "openai",
    "expert",
    "maya_iris",
    { reviseMode: true, maya: "只修改指定句子", iris: "" },
    "",
    undefined,
    "facebook",
  );

  assert.equal(result.dispatchData?.social_copy, "修改後的測試稿");
  assert.deepEqual(calls, ["openai"], "修改模式成功時只呼叫 OpenAI，不可呼叫 Anthropic");
} finally {
  globalThis.fetch = priorFetch;
  for (const key of envKeys) {
    if (priorEnv[key] === undefined) delete process.env[key];
    else process.env[key] = priorEnv[key];
  }
}
console.log("revise-provider 測試通過");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
