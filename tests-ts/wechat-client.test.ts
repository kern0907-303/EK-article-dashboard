import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findWechatDraftByTitle, resetWechatTokenCache, sendWechatDraft, WechatApiError, type WechatDraftInput } from "../src/lib/wechat-client";

const input: WechatDraftInput = {
  title: "一篇文章",
  author: "和频共振",
  digest: "摘要",
  content: "<section><p>正文</p></section>",
  cover: Buffer.from("cover"),
  bodyImages: [{ buffer: Buffer.from("body"), filename: "body.jpg" }],
};

const response = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

void (async () => {
{
  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes("stable_token")) return response({ access_token: "TOKEN", expires_in: 7200 });
    if (String(url).includes("media/uploadimg")) return response({ url: "https://mmbiz.qpic.cn/body" });
    if (String(url).includes("material/add_material")) return response({ media_id: "COVER_MEDIA" });
    if (String(url).includes("draft/add")) return response({ media_id: "DRAFT_MEDIA" });
    throw new Error(`unexpected ${url}`);
  };
  const [result, duplicate] = await Promise.all([
    sendWechatDraft(input, { fetchImpl: fakeFetch, appId: "APP", appSecret: "SECRET" }),
    sendWechatDraft(input, { fetchImpl: fakeFetch, appId: "APP", appSecret: "SECRET" }),
  ]);
  assert.equal(result.mediaId, "DRAFT_MEDIA");
  assert.equal(duplicate.mediaId, "DRAFT_MEDIA");
  assert.equal(calls.filter((url) => url.includes("draft/add")).length, 1);
}

for (const code of [40164, 48001]) {
  const fakeFetch: typeof fetch = async (url) => {
    if (String(url).includes("stable_token")) return response({ access_token: "TOKEN", expires_in: 7200 });
    return response({ errcode: code, errmsg: code === 40164 ? "ip not in whitelist" : "no permission" });
  };
  await assert.rejects(() => sendWechatDraft(input, { fetchImpl: fakeFetch, appId: "APP", appSecret: "SECRET" }), (error: unknown) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.code, code);
    assert.ok(error.message.includes(code === 40164 ? "服务器 IP 未加入白名单" : "账号没有此接口权限"));
    assert.ok(!error.message.includes("SECRET") && !error.message.includes("TOKEN"));
    return true;
  });
}

{
  const fakeFetch: typeof fetch = async (url) => {
    if (String(url).includes("stable_token")) return response({ access_token: "TOKEN", expires_in: 7200 });
    if (String(url).includes("media/uploadimg")) return response({ url: "https://mmbiz.qpic.cn/body" });
    if (String(url).includes("material/add_material")) return response({ media_id: "COVER_MEDIA" });
    if (String(url).includes("draft/add")) throw new DOMException("timed out", "TimeoutError");
    throw new Error("unexpected");
  };
  await assert.rejects(() => sendWechatDraft(input, { fetchImpl: fakeFetch, appId: "APP", appSecret: "SECRET" }), (error: unknown) => {
    assert.ok(error instanceof WechatApiError);
    assert.equal(error.unknown, true);
    return true;
  });
}

const source = readFileSync("src/lib/wechat-client.ts", "utf8");
assert.ok(!/freepublish|message\/mass\/sendall|message\/mass\/send/.test(source), "不可包含發布或群發接口");

resetWechatTokenCache();
{
  const fakeFetch: typeof fetch = async (url) => {
    if (String(url).includes("stable_token")) return response({ access_token: "LOOKUP_TOKEN", expires_in: 7200 });
    if (String(url).includes("draft/batchget")) return response({ total_count: 1, item: [{ media_id: "FOUND_MEDIA", content: { news_item: [{ title: "完全相同标题", digest: "完全相同摘要" }] } }] });
    throw new Error("unexpected");
  };
  assert.equal(await findWechatDraftByTitle("完全相同标题", "完全相同摘要", { fetchImpl: fakeFetch, appId: "LOOKUP_APP", appSecret: "LOOKUP_SECRET" }), "FOUND_MEDIA");
}

resetWechatTokenCache();
{
  const fakeFetch: typeof fetch = async (url) => {
    if (String(url).includes("stable_token")) return response({ access_token: "LOOKUP_TOKEN_2", expires_in: 7200 });
    if (String(url).includes("draft/batchget")) return response({ total_count: 1, item: [{ media_id: "OTHER_MEDIA", content: { news_item: [{ title: "其他标题", digest: "其他摘要" }] } }] });
    throw new Error("unexpected");
  };
  assert.equal(await findWechatDraftByTitle("找不到", "找不到", { fetchImpl: fakeFetch, appId: "LOOKUP_APP_2", appSecret: "LOOKUP_SECRET_2" }), null);
}

resetWechatTokenCache();
{
  let batchgetCalls = 0;
  const fakeFetch: typeof fetch = async (url) => {
    if (String(url).includes("stable_token")) return response({ access_token: "LOOKUP_TOKEN_3", expires_in: 7200 });
    if (String(url).includes("draft/batchget")) { batchgetCalls += 1; return response({ errcode: 48001, errmsg: "no permission" }); }
    throw new Error("unexpected");
  };
  await assert.rejects(() => findWechatDraftByTitle("查询失败", "查询失败", { fetchImpl: fakeFetch, appId: "LOOKUP_APP_3", appSecret: "LOOKUP_SECRET_3" }), (error: unknown) => error instanceof WechatApiError && error.code === 48001);
  assert.equal(batchgetCalls, 1, "batchget 失败时只查询一次，呼叫端应保持 unknown 不变");
}
console.log("wechat-client 測試通過");
})();
