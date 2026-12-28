import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { completeJson, JsonCompletionError } from "../src/lib/social-image-server";
import { ARTICLE_JSON_SCHEMA, buildGenerateUser, mergeSupplement, parseGenerated, publicModelError, SYSTEM } from "../src/app/api/wechat/generate/route";
import { WECHAT_REVIEW_TIMEOUTS } from "../src/lib/wechat-review";
import type { WechatBlock } from "../src/lib/wechat-render";

const originalFetch = globalThis.fetch;
const originalKeys = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, gemini: process.env.GEMINI_API_KEY };

const response = (body: unknown, init: ResponseInit = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
const validArticle = {
  title: "频率共振跟生活的关系",
  digest: "从共振现象看见日常选择中的重复节奏。",
  blocks: [
    { type: "p", text: "所谓" },
    { type: "image", text: "", url: "", alt: "波形", prompt: "soft wave" },
    { type: "h2", text: "先看现象" },
    { type: "image", text: "", url: "", alt: "生活场景", prompt: "quiet room" },
  ],
  coverPrompt: "A quiet visual metaphor of resonance",
};

function setKeys(anthropic: string, openai = "", gemini = ""): void {
  process.env.ANTHROPIC_API_KEY = anthropic;
  process.env.OPENAI_API_KEY = openai;
  process.env.GEMINI_API_KEY = gemini;
}

void (async () => {
  {
    setKeys("anthropic-test");
    let requestBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (_url, init) => {
      requestBody = JSON.parse(String(init?.body || "")) as Record<string, unknown>;
      return response({ content: [{ type: "tool_use", name: "write_article", input: validArticle }] });
    }) as typeof fetch;
    const result = await completeJson("system", "user", ARTICLE_JSON_SCHEMA, 8000, 1000);
    assert.deepEqual(result, validArticle, "Anthropic tool_use 應直接回傳 input");
    const sentBody = requestBody as unknown as Record<string, unknown>;
    assert.deepEqual(sentBody.tool_choice, { type: "tool", name: "write_article" });
    assert.equal(Array.isArray(sentBody.tools), true);
  }

  {
    setKeys("anthropic-test", "openai-test");
    const calls: string[] = [];
    globalThis.fetch = (async (url) => {
      calls.push(String(url));
      if (String(url).includes("anthropic.com")) return response({ content: [{ type: "tool_use", input: { title: "缺欄位" } }] });
      return response({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(validArticle) } }] });
    }) as typeof fetch;
    const result = await completeJson("system", "user", ARTICLE_JSON_SCHEMA, 8000, 1000);
    assert.deepEqual(result, validArticle, "Anthropic 驗證失敗後應改用 OpenAI");
    assert.deepEqual(calls.map((url) => url.includes("anthropic.com") ? "anthropic" : "openai"), ["anthropic", "openai"]);
  }

  {
    setKeys("anthropic-test", "openai-test", "gemini-test");
    globalThis.fetch = (async (url) => {
      if (String(url).includes("anthropic.com")) return response("anthropic unavailable", { status: 503 });
      if (String(url).includes("openai.com")) return response("openai unavailable", { status: 429 });
      return response("gemini unavailable", { status: 500 });
    }) as typeof fetch;
    await assert.rejects(() => completeJson("system", "user", ARTICLE_JSON_SCHEMA, 8000, 1000), (error: unknown) => {
      assert.ok(error instanceof JsonCompletionError);
      assert.equal(error.kind, "call");
      assert.equal(error.failures.length, 3);
      assert.match(error.message, /anthropic.*503/);
      assert.match(error.message, /openai.*429/);
      assert.match(error.message, /gemini.*500/);
      assert.doesNotMatch(error.message, /anthropic-test|openai-test|gemini-test/);
      assert.match(publicModelError(error), /^模型呼叫失败：/);
      return true;
    });
  }

  {
    const raw = `前面说明\n{"title":"标题","digest":"摘要","blocks":[{"type":"p","text":"所谓"共振"会在生活里被感受到。","url":"","alt":"","prompt":""},{"type":"image","text":"","url":"","alt":"图一","prompt":"one"},{"type":"image","text":"","url":"","alt":"图二","prompt":"two"}],"coverPrompt":"cover"}\n后面说明`;
    const parsed = parseGenerated(raw);
    assert.equal(parsed.title, "标题", "JSON 前后夹说明时应抓出物件");
    assert.equal(parsed.blocks[0].type, "p");
    assert.equal((parsed.blocks[0] as { text: string }).text, "所谓\"共振\"会在生活里被感受到。", "正文半形双引号应可修復");
    const nested = parseGenerated({ ...validArticle, blocks: JSON.stringify(validArticle.blocks) });
    assert.equal(nested.blocks.filter((block) => block.type === "image").length, 2, "Anthropic 將 blocks 包成 JSON 字串時仍應可驗證");
    setKeys("", "openai-test");
    globalThis.fetch = (async () => response({ choices: [{ finish_reason: "stop", message: { content: raw } }] })) as typeof fetch;
    const recovered = await completeJson("system", "user", ARTICLE_JSON_SCHEMA, 8000, 1000);
    assert.equal(parseGenerated(recovered).blocks[0].type, "p", "completeJson 文字前後夾說明時應走保底解析");
  }

  const routeSource = readFileSync("src/app/api/wechat/generate/route.ts", "utf8");
  assert.ok(routeSource.includes("completeJson"), "generate 應使用 completeJson");
  assert.ok(!routeSource.includes("completeText"), "generate 不應退回 completeText");
  assert.ok(routeSource.includes('console.error("[wechat/generate]"'), "generate 失敗要寫入可查的 Render log");
  assert.ok(routeSource.includes("审稿失败："), "審稿失敗原因要顯示在文章錯誤欄");
  assert.ok(routeSource.includes("review_error"), "審稿失敗原因要寫入 review_error");
  assert.ok(!routeSource.includes("模型没有回传可读取的 JSON"), "不可再把所有錯誤混成舊訊息");
  assert.match(SYSTEM, /能量/, "SYSTEM 應明確告訴模型避開能量紅線");
  assert.match(SYSTEM, /卡住/, "SYSTEM 應明確告訴模型避開卡字紅線");
  assert.match(SYSTEM, /语气要有温度/, "SYSTEM 应要求文章有温度");
  assert.match(SYSTEM, /正文 1800 到 2300 字（不含标题与图片描述，写不满 1800 字视为未完成）/);
  assert.match(SYSTEM, /正文少于 1800 字视为未完成，请继续写满/);
  const supplementBase: WechatBlock[] = [{ type: "p", text: "原有段落" }, { type: "image", url: "", alt: "图一", prompt: "one" }, { type: "h2", text: "标题" }, { type: "image", url: "", alt: "图二", prompt: "two" }];
  const supplementBlocks: WechatBlock[] = [{ type: "p", text: "新增段落一" }, { type: "p", text: "新增段落二" }];
  const supplemented = mergeSupplement({ ...validArticle, blocks: supplementBase }, { ...validArticle, blocks: supplementBlocks });
  assert.equal(supplemented.blocks[0].type === "image" ? "" : supplemented.blocks[0].text, "原有段落", "补写不可覆盖原有段落");
  assert.ok(supplemented.blocks.some((block) => block.type === "p" && block.text === "新增段落一"));
  const briefUser = buildGenerateUser("原题", { title: "固定标题", readerQuestion: "读者问题", physics: "共振现象", psychology: "心理落点", unitTitle: "单元", unitQuestion: "单元问题" }, "看不见的规则", 7);
  for (const text of ["固定标题", "读者问题", "共振现象", "心理落点", "单元问题"]) assert.ok(briefUser.includes(text));
  const noUnitUser = buildGenerateUser("原题", { title: "固定标题", readerQuestion: "读者问题", physics: "共振现象", psychology: "心理落点", unitTitle: "", unitQuestion: "" }, "看不见的规则", 1);
  assert.ok(!noUnitUser.includes("本单元要回答"));
  assert.deepEqual(WECHAT_REVIEW_TIMEOUTS, { anthropic: 100_000, openai: 40_000, gemini: 40_000, total: 110_000 });

  globalThis.fetch = originalFetch;
  if (originalKeys.anthropic === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = originalKeys.anthropic;
  if (originalKeys.openai === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKeys.openai;
  if (originalKeys.gemini === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalKeys.gemini;
  console.log("wechat-generate 測試通過");
})().catch((error) => {
  globalThis.fetch = originalFetch;
  throw error;
});
