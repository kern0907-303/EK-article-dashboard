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

test("successful scheduling returns the committed queue with the draft", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const id = "00000000-0000-4000-8000-000000000001";
  const at = new Date(Date.now()+3600000).toISOString();
  const row = { id, brand_id: "abl", status: "draft", revision: 1, content: "今天我們聊聊休息。",
    image_url: "https://stub.supabase.test/storage/v1/object/public/social-images/example.jpg", queue_id: null as string | null };
  const queue = { id: "queue-id", status: "pending", scheduled_at: at, error: null };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/rpc/draft_desk_action")) {
      row.status = "scheduled"; row.revision = 2; row.queue_id = queue.id;
      return Response.json({ draft: row, queue_id: queue.id });
    }
    return Response.json(path.endsWith("/post_drafts") ? [row] : [queue]);
  }) as typeof fetch;
  const response = await act(new Request("https://example.test/api/desk/"+id, {
    method: "POST", body: JSON.stringify({ action: "schedule", revision: 1, content: row.content, image_url: row.image_url, at }),
  }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.draft.queue.status, "pending");
  assert.equal(result.draft.queue.scheduled_at, at);
});

test("image responses preserve locally edited text and selection", async () => {
  const { mergeDeskImage } = await import("@/lib/draft-desk");
  const local = { content: "正在改的字", opening_index: 2, revision: 4 } as import("@/lib/draft-desk").Draft;
  const server = { content: "舊稿", opening_index: 0, revision: 4, candidate_image_url: "new",
    candidate_thumb_url: "thumb", image_scene: "場景", image_count: 2 } as import("@/lib/draft-desk").Draft;
  const merged = mergeDeskImage(local, server);
  assert.equal(merged.content, local.content);
  assert.equal(merged.opening_index, 2);
  assert.equal(merged.candidate_image_url, "new");
});

test("brand errors return individual words and sentences", async () => {
  const { validateCopy, DeskError } = await import("@/lib/draft-desk-server");
  assert.throws(() => validateCopy("這個設備可以治療失眠。", false), (e: unknown) => {
    assert.ok(e instanceof DeskError);
    const hits = e.details.hits as Array<{ word: string; sentence: string }>;
    return Array.isArray(hits) && hits.some(h => h.word && h.sentence.includes(h.word));
  });
});

test("workspace handoffs do not point at the new home", async () => {
  const { readFileSync, readdirSync, statSync } = await import("node:fs");
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = dir + "/" + name;
    return statSync(path).isDirectory() ? walk(path) : /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
  const forbidden = "/" + "?brand=";
  for (const path of walk("src")) assert.ok(!readFileSync(path, "utf8").includes(forbidden), path);
});

test("unsupported and corrupt mobile images return a readable error", async () => {
  const { POST } = await import("@/app/api/desk/[id]/image/route");
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const id = "00000000-0000-4000-8000-000000000001";
  globalThis.fetch = (async () => Response.json([{ id, brand_id: "abl" }])) as typeof fetch;
  for (const type of ["image/heic", "image/jpeg"]) {
    const form = new FormData();
    form.set("file", new File(["not an image"], "photo", { type }));
    const response = await POST(new Request("https://example.test/image", { method: "POST", body: form }), { params: Promise.resolve({ id }) });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /這張圖的格式讀不了/);
  }
});

test("scheduled list includes Facebook sent with active Threads, deduplicates and sorts failures first", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const at = (day: number) => "2027-01-0" + day + "T00:00:00Z";
  const row = (id: string, fb: string, day: number, th?: string, td = day + 1) => ({
    id, suggested_at: at(day), publish_queue: { status: fb, scheduled_at: at(day) },
    threads_queue: th ? { status: th, scheduled_at: at(td) } : null,
  });
  const rows: Array<{ id: string; suggested_at: string; publish_queue: { status: string; scheduled_at: string } | null; threads_queue?: { status: string; scheduled_at: string } | null }> = [row("sent","sent",1), row("partial","partial",1), row("later","pending",3),
    row("earlier","sending",2), row("failed","failed",4), row("thread-failed","sent",1,"failed"),
    row("thread-active","sent",2,"pending",4), { id:"missing",suggested_at:at(5),publish_queue:null }];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input)), q = u.searchParams;
    const fb = q.get("publish_queue.status"), th = q.get("threads_queue.status");
    const selected = rows.filter(r => {
      if (q.get("queue_id") === "is.null") return !r.publish_queue;
      if (fb && !fb.includes(r.publish_queue?.status || "impossible")) return false;
      if (th && !th.includes(r.threads_queue?.status || "impossible")) return false;
      return Boolean(r.publish_queue);
    });
    if (init?.method === "HEAD") return new Response(null, { headers: { "content-range": "0-0/" + selected.length } });
    return Response.json(selected);
  }) as typeof fetch;
  const result = await (await list(new Request("https://example.test/api/desk?tab=scheduled"))).json();
  assert.deepEqual(result.rows.map((r: { id: string }) => r.id), ["thread-failed", "failed", "missing", "earlier", "later", "thread-active"]);
  assert.equal(result.count, 6);
});

test("missing queue uses schedule, pending queue uses edit", async () => {
  const { deskScheduleAction } = await import("@/lib/draft-desk");
  assert.equal(deskScheduleAction({ status: "scheduled", queue: null }), "schedule");
  assert.equal(deskScheduleAction({ status: "scheduled", queue: { id: "q", status: "failed", scheduled_at: "", error: null } }), "schedule");
  assert.equal(deskScheduleAction({ status: "scheduled", queue: { id: "q", status: "pending", scheduled_at: "", error: null } }), "edit");
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const id = "00000000-0000-4000-8000-000000000001";
  const row = { id, brand_id: "abl", status: "scheduled", revision: 1, content: "今天聊聊休息。", queue_id: null };
  let rpcAction = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (new URL(String(input)).pathname.includes("/rpc/")) {
      rpcAction = JSON.parse(String(init?.body)).p_action;
      return Response.json({});
    }
    return Response.json([row]);
  }) as typeof fetch;
  const response = await act(new Request("https://example.test/api/desk/"+id, {
    method: "POST", body: JSON.stringify({ action: deskScheduleAction({ status: "scheduled", queue: null }),
      revision: 1, content: row.content, image_url: "https://stub.supabase.test/storage/v1/object/public/social-images/example.jpg",
      at: new Date(Date.now()+3600000).toISOString() }),
  }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  assert.equal(rpcAction, "schedule");
});

test("accepting normalization preserves all original action options", async () => {
  const { continueDeskAction } = await import("@/lib/draft-desk");
  const next = continueDeskAction({ kind: "schedule", extra: { confirmUnknown: true, syncWebsite: false, force: true } }, "改好");
  assert.deepEqual(next, { kind: "schedule", extra: { confirmUnknown: true, syncWebsite: false, force: true,
    acceptNormalized: true, content: "改好" } });
});
