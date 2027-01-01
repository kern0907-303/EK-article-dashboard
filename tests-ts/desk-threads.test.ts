import assert from "node:assert/strict";
import { test } from "node:test";
import { validateThreadsCopy } from "@/lib/draft-desk-server";
import { followThreadsTime, threadsDefaultTime, scheduledCards, classifyDialogue, isDeskPerformancePost, threadsPendingChange } from "@/lib/draft-desk";
import { POST, PATCH } from "@/app/api/desk/[id]/route";

const id = "00000000-0000-4000-8000-000000000001";
const ctx = { params: Promise.resolve({ id }) };
const at = new Date(Date.now() + 86400000).toISOString();
const later = new Date(Date.parse(at) + 86400000).toISOString();
const base = { id, brand_id:"abl", status:"scheduled", revision:3, content:"假稿長版。",
  queue_id:"fb", social_queue_id:null, threads_content:"假稿短版。", threads_at:later,
  also_threads:true, suggested_at:at, image_url:"https://stub.supabase.test/storage/v1/object/public/social-images/example.jpg" };

test("Threads copy rejects blank, length, links and first comment", () => {
  for (const value of [" ", "字".repeat(481), "看 https://example.test", "【首則留言】", "example.com"])
    assert.throws(() => validateThreadsCopy(value, false));
  assert.throws(() => validateThreadsCopy("字".repeat(481), false), /481/);
});

test("Threads default time follows Facebook until explicitly changed", () => {
  assert.equal(threadsDefaultTime(at), later);
  assert.equal(followThreadsTime(at, later, later), new Date(Date.parse(later)+86400000).toISOString());
  assert.equal(followThreadsTime(at, "2027-05-01T00:00:00Z", later), "2027-05-01T00:00:00Z");
});

test("sent Facebook remains visible while Threads is active and dialogue attribution is shared", () => {
  const rows = [
    { suggested_at:at, publish_queue:{status:"sent",scheduled_at:at}, threads_queue:{status:"sent",scheduled_at:later} },
    { suggested_at:at, publish_queue:{status:"sent",scheduled_at:at}, threads_queue:{status:"pending",scheduled_at:later} },
    { suggested_at:at, publish_queue:{status:"sent",scheduled_at:at}, threads_queue:{status:"failed",scheduled_at:later} },
  ];
  assert.deepEqual(scheduledCards(rows), [rows[2],rows[1]]);
  assert.equal(classifyDialogue("x","manual-abl-dialogue-example",new Set()),true);
  assert.equal(classifyDialogue("x",null,new Set(["x"])),true);
});

test("single Threads action calls only the combined RPC without a Facebook image", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const calls: { path: string; body?: Record<string,unknown> }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(path.includes("/post_drafts") ? [{ ...base, image_url:null }] : path.includes("/publish_queue") ? [{id:"fb",status:"sent",scheduled_at:at}] : {});
  }) as typeof fetch;
  const response = await POST(new Request("https://example.test/api/desk/"+id, { method:"POST",
    body:JSON.stringify({ action:"threads_schedule", revision:3, threads_content:"假稿短版。", threads_at:later }) }),ctx);
  assert.equal(response.status,200);
  const rpc = calls.find(c=>c.path.endsWith("/rpc/draft_desk_action"));
  assert.equal(rpc?.body?.p_action,"threads_schedule");
  assert.equal(rpc?.body?.p_threads_at,later);
  assert(!calls.some(c=>c.path.includes("draft_publish_website")));
});

test("Threads-only save cannot change Facebook content and can clear the short copy", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  let body: Record<string,unknown> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "PATCH") return Response.json([{ ...base, social_queue_id:null }]);
    body = JSON.parse(String(init.body)); return Response.json([{...base, revision:4}]);
  }) as typeof fetch;
  const response = await PATCH(new Request("https://example.test/api/desk/"+id, {method:"PATCH",
    body:JSON.stringify({ revision:3, threadsOnly:true, content:"不得寫入", threads_content:null, also_threads:false }) }),ctx);
  assert.equal(response.status,200);
  assert.deepEqual(body,{threads_content:null,also_threads:false});
});

test("invalid Threads blocks joint scheduling before any RPC", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic";
  const paths: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname; paths.push(path);
    return Response.json(path.includes("/post_drafts") ? [{...base,status:"draft",queue_id:null}] : {});
  }) as typeof fetch;
  const response = await POST(new Request("https://example.test/api/desk/"+id,{method:"POST",
    body:JSON.stringify({ action:"schedule", revision:3, content:"假稿長版。", at, image_url:base.image_url,
      also_threads:true,threads_content:"字".repeat(481),threads_at:later }) }),ctx);
  assert.equal(response.status,422);
  assert.match((await response.json()).error,/481/);
  assert(!paths.some(p=>p.includes("/rpc/")));
});

test("performance includes ABL Facebook and Threads only", () => {
  assert.equal(isDeskPerformancePost({brand:"abl",platform:"facebook"}),true);
  assert.equal(isDeskPerformancePost({brand:"abl",platform:"threads"}),true);
  assert.equal(isDeskPerformancePost({brand:"abl",platform:"instagram"}),false);
  assert.equal(isDeskPerformancePost({brand:"nas",platform:"threads"}),false);
});

test("pending Threads compares normalized copy and timestamps against the queue", () => {
  const draft = { threads_content:"  假稿\r\n短版  ", threads_at:null, also_threads:true,
    threads_queue:{ id:"th", status:"pending", scheduled_at:later, error:null, post_url:null, content:"假稿\n短版" } };
  assert.equal(threadsPendingChange(draft),null);
  assert.equal(threadsPendingChange({...draft,threads_at:later}),null);
  assert.equal(threadsPendingChange({...draft,threads_at:at}),"edit");
  assert.equal(threadsPendingChange({...draft,threads_content:"新短版"}),"edit");
  assert.equal(threadsPendingChange({...draft,also_threads:false}),"cancel");
  assert.equal(threadsPendingChange({...draft,threads_queue:{...draft.threads_queue,status:"sent"}}),null);
});
