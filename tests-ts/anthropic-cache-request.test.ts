import assert from "node:assert/strict";
import { anthropicFetch } from "../src/lib/anthropic-cache";
import { callConfiguredTextModelOnceWithUsage } from "../src/lib/ai-text";
import { completeText } from "../src/lib/social-image-server";

async function main() {
  const savedFetch = globalThis.fetch;
  const savedKey = process.env.ANTHROPIC_API_KEY;
  const savedProvider = process.env.AI_PROVIDER;
  const requests: Array<{ system: Array<{ text: string; cache_control: unknown }>; messages: Array<{ content: string }>; cache_control?: unknown }> = [];
  process.env.ANTHROPIC_API_KEY = "test-only";
  process.env.AI_PROVIDER = "anthropic";
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ content: [{ type: "text", text: '{"ok":true}' }], usage: { input_tokens: 10, output_tokens: 2, cache_creation_input_tokens: 20, cache_read_input_tokens: 30 } }), { status: 200 });
  };
  try {
    const rules = "寫作規則\n品牌規則\n審稿規則";
    const result = await callConfiguredTextModelOnceWithUsage("本篇題目", undefined, rules);
    assert.equal(requests[0].system[0].text, rules);
    assert.deepEqual(requests[0].system[0].cache_control, { type: "ephemeral" });
    assert.equal(requests[0].messages[0].content, "本篇題目");
    assert.equal(result.calls[0].inputTokens, 60);
    assert.equal(result.calls[0].cacheReadInputTokens, 30);
    assert.equal(result.calls[0].estimatedCostUsd, 0.000144);
    await completeText(rules, "本篇草稿");
    assert.equal(requests[1].system[0].text, rules);
    assert.deepEqual(requests[1].system[0].cache_control, { type: "ephemeral" });
    assert.equal(requests[1].messages[0].content, "本篇草稿");
    const system = [{ type: "text", text: rules, cache_control: { type: "ephemeral" } }];
    await anthropicFetch("https://example.invalid", { body: JSON.stringify({ model: "test", system, messages: [] }) });
    assert.deepEqual(requests[2].system, system);
    assert.equal(requests[2].cache_control, undefined);
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = savedKey;
    if (savedProvider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = savedProvider;
  }
  console.log("提示快取請求測試通過");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
