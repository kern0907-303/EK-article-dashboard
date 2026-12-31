import assert from "node:assert/strict";
import { test } from "node:test";
import { firstParagraph, firstSentence, replaceOpening, safeReturnPath, websiteParts, queueCopy, classifyDialogue, median, inputToIso } from "@/lib/draft-desk";
import { GET as list } from "@/app/api/desk/route";
import { POST as act } from "@/app/api/desk/[id]/route";

test("normalizes paragraphs, closing quotes and website copy", () => {
  assert.equal(firstParagraph("\r\n  「好，那我搬走。」\r\n\r\n第二段"), "「好，那我搬走。」");
  assert.equal(firstSentence("  ## 「好，那我搬走。」\r\n下一行"), "「好，那我搬走。」");
  assert.equal(replaceOpening("第一段\r\n\r\n第二段", "新開頭"), "新開頭\n\n第二段");
  assert.deepEqual(websiteParts("# 標題。\n\n正文\n\n【首則留言】\n留言"), { title: "標題。", content: "# 標題。\n\n正文" });
  const copy = queueCopy("正文", "id");
  assert.ok(copy.includes("https://erickfirm.com/insights/id?source=fb-abl-id"));
  assert.equal(queueCopy(copy, "id"), copy);
});
test("login returns only to a local path", () => {
  assert.equal(safeReturnPath("/desk/abc?tab=draft"), "/desk/abc?tab=draft");
  for (const path of ["//evil.test", "/%2felf.test", "/\\evil.test", "https://evil.test", "/api/login", "/login"]) assert.equal(safeReturnPath(path), "/");
});
test("performance grouping and unknown metrics", () => {
  assert.equal(classifyDialogue("q1", null, new Set(["q1"])), true);
  assert.equal(classifyDialogue("q2", "manual-abl-dialogue-01", new Set()), true);
  assert.equal(classifyDialogue("q3", null, new Set()), false);
  assert.equal(median([null, 4, 2]), 3);
  assert.equal(median([null]), null);
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  assert.equal(inputToIso(day + "T20:10"), new Date(day + "T12:10:00Z").toISOString());
});
test("list requests only summary columns and schedule without an image is rejected", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const calls: string[] = [];
  const id = "00000000-0000-4000-8000-000000000001";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)); calls.push(url.toString());
    const rows = init?.method === "HEAD" ? null : [{ id, brand_id: "abl", status: "draft", revision: 1, content: "假稿", image_url: null }];
    return new Response(rows ? JSON.stringify(rows) : null, { status: 200, headers: { "content-range": "0-0/1" } });
  }) as typeof fetch;
  await list(new Request("https://example.test/api/desk?tab=draft"));
  assert.ok(calls[0].includes("first_sentence"));
  assert.ok(!new URL(calls[0]).searchParams.get("select")?.split(",").includes("content"));
  const response = await act(new Request("https://example.test/api/desk/" + id, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "schedule", revision: 1, content: "假稿", at: new Date(Date.now()+3600000).toISOString() }),
  }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 400);
  assert.ok(calls.every(c => !c.includes("/rpc/")));
});

test("stale revision is rejected and repeat scheduling returns the existing pending queue", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const id = "00000000-0000-4000-8000-000000000001";
  const calls: string[] = [];
  const row = { id, brand_id: "abl", status: "scheduled", revision: 3, content: "示例", queue_id: "queue",
    queue: { id: "queue", status: "pending", scheduled_at: new Date(Date.now()+3600000).toISOString() } };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input)); calls.push(url.pathname);
    return Response.json(url.pathname.endsWith("/post_drafts") ? [row] : [{ ...row.queue }]);
  }) as typeof fetch;
  const invoke = (action: string, revision: number) => act(new Request("https://example.test/api/desk/"+id, {
    method: "POST", body: JSON.stringify({ action, revision, content: "示例" }),
  }), { params: Promise.resolve({ id }) });
  assert.equal((await invoke("cancel", 2)).status, 409);
  const repeat = await invoke("schedule", 3);
  assert.equal(repeat.status, 200);
  assert.equal((await repeat.json()).queue_id, "queue");
  assert.ok(calls.every(p => !p.includes("/rpc/")));
});
test("a queue that has begun sending cannot be edited", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const id = "00000000-0000-4000-8000-000000000001";
  const row = { id, brand_id: "abl", status: "scheduled", revision: 3, content: "示例",
    queue_id: "queue", image_url: "https://stub.supabase.test/storage/v1/object/public/social-images/example.jpg" };
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input)); calls.push(url.pathname);
    return Response.json(url.pathname.endsWith("/post_drafts") ? [row] : [{ id: "queue", status: "sending" }]);
  }) as typeof fetch;
  const response = await act(new Request("https://example.test/api/desk/"+id, {
    method: "POST", body: JSON.stringify({ action: "edit", revision: 3, content: "示例",
      at: new Date(Date.now()+3600000).toISOString() }),
  }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 409);
  assert.ok(calls.every(p => !p.includes("/rpc/")));
});
