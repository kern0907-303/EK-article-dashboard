import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTOMATIC_THREADS_BRANDS, isAutomaticThreadsBrand } from "@/lib/automatic-threads-brands";
import { applyThreadsReview, generateThreadsForTomorrow } from "@/lib/threads-direct-server";
import { runDailyThreadsSeedProcess } from "@/lib/threads-fb-seed-server";
import { DELIVERY_SYSTEM_HOLD_MARKER } from "@/lib/threads-notification-recovery";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
process.env.THREADS_REVIEW_ENABLED = "true";
process.env.N8N_THREADS_REVIEW_FORM_URL = "https://example.test/review";
process.env.TELEGRAM_BOT_TOKEN = "stub-token";
process.env.TELEGRAM_CHAT_ID = "stub-chat";
const now = new Date("2026-12-31T13:30:00Z");
const brands = ["abl", "nas", "i8"] as const;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

test("automatic generation and both retry rounds leave ABL cancelled and untouched", async () => {
  assert.deepEqual(AUTOMATIC_THREADS_BRANDS, ["nas", "i8"]);
  assert.equal(isAutomaticThreadsBrand("abl"), false);
  const runs = ["old", "same"].flatMap(round => brands.map(brand => ({
    id: `${round}-${brand}`, queue_id: `q-${round}-${brand}`, brand,
    posting_date: "2027-01-01", structure_type: "J1", original_content: "舊稿",
    review_status: "delivery_failed", error_reason: DELIVERY_SYSTEM_HOLD_MARKER,
    notified_at: null as string | null, review_token_hash: null as string | null,
  })));
  const queues = runs.map(r => ({ id: r.queue_id, brand: r.brand, status: "cancelled", error: DELIVERY_SYSTEM_HOLD_MARKER,
    scheduled_at: "2027-01-01T12:10:00Z", content: "舊稿", experiment_json: {} }));
  const claims: string[] = [], notified: string[] = [], touched: string[] = [], unexpected: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)), method = init?.method || "GET";
    if (url.hostname === "api.telegram.org") {
      const message = JSON.parse(String(init?.body)).text as string;
      const brand = message.includes("平衡空間") ? "nas" : message.includes("初八企業顧問") ? "i8" : "abl";
      notified.push(brand); return json({ ok: true });
    }
    if (url.hostname !== "stub.supabase.test") { unexpected.push(url.hostname); throw Error("unexpected external request"); }
    const table = url.pathname.split("/").pop(), body = init?.body ? JSON.parse(String(init.body)) : {};
    const id = url.searchParams.get("id")?.replace("eq.", "");
    if (table === "threads_direct_daily_runs") {
      if (method === "POST") { claims.push(body.brand); return json([]); }
      if (method === "PATCH") {
        const row = runs.find(r => r.id === id); assert.ok(row); touched.push(row.brand);
        Object.assign(row, body); return json([row]);
      }
      if (id) { const row = runs.find(r => r.id === id); return json(row ? [row] : []); }
      if (url.searchParams.has("created_at")) return json(runs.filter(r => r.id.startsWith("same")));
      if (url.searchParams.has("generation_status")) return json(runs.filter(r => r.id.startsWith("old")));
      return json([]);
    }
    if (table === "social_publish_queue") {
      const row = queues.find(q => q.id === id); assert.ok(row);
      if (method === "PATCH") { touched.push(row.brand); Object.assign(row, body); }
      return json([row]);
    }
    unexpected.push(`${method} ${table}`); throw Error("unexpected request");
  }) as typeof fetch;
  const result = await generateThreadsForTomorrow(now);
  assert.deepEqual(claims.sort(), ["i8", "nas"]);
  assert.deepEqual(notified.sort(), ["i8", "i8", "nas", "nas"]);
  assert.deepEqual(result.notified.sort(), ["i8", "i8", "nas", "nas"]);
  assert.ok(touched.every(brand => brand !== "abl"));
  assert.ok(queues.filter(q => q.brand === "abl").every(q => q.status === "cancelled"));
  assert.ok(queues.filter(q => q.brand !== "abl").every(q => q.status === "pending"));
  assert.deepEqual(unexpected, []);
});

test("seed expansion and scheduling skip ABL even with a qualifying source and waiting draft", async () => {
  const published = "2026-12-27T00:00:00Z", synced = "2026-12-30T02:00:00Z";
  const queue = brands.map(brand => ({ id: `q-${brand}`, brand, content: "來源", result: { postId: brand }, sent_at: published }));
  const direct = brands.map(brand => ({ queue_id: `q-${brand}`, brand, structure_type: "J1", generation_status: "generated" }));
  const snapshots = brands.map(brand => ({ queue_id: `q-${brand}`, brand, platform: "threads", post_id: brand,
    published_at: published, source_synced_at: synced, views: 100, reader_replies: 3 }));
  const scheduled: string[] = [], unexpected: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)), table = url.pathname.split("/").pop(), query = url.searchParams;
    const method = init?.method || "GET";
    if (url.hostname !== "stub.supabase.test") { unexpected.push(url.hostname); throw Error("unexpected external request"); }
    if (table === "social_publish_queue") return json(queue);
    if (table === "threads_direct_daily_runs") return json(direct);
    if (table === "post_snapshots") return json(snapshots);
    if (table === "publish_queue") return json([]);
    if (table === "threads_fb_seed_drafts") {
      if (query.has("source_threads_queue_id")) return json([{ source_threads_queue_id: "q-nas" }, { source_threads_queue_id: "q-i8" }]);
      const brand = query.get("brand")?.replace("eq.", "");
      if (query.get("status") === "eq.draft") return json([{ id: `seed-${brand}`, draft_content: "長文" }]);
      return json([]);
    }
    if (table === "schedule_threads_fb_seed" && method === "POST") {
      const body = JSON.parse(String(init?.body)); scheduled.push(body.p_seed_id); return json(`queue-${body.p_seed_id}`);
    }
    unexpected.push(`${method} ${table}`); throw Error("unexpected request");
  }) as typeof fetch;
  const result = await runDailyThreadsSeedProcess(now, { snapshotsAlreadySynced: true });
  assert.equal(result.eligible, 2);
  assert.deepEqual(result.generated, []);
  assert.deepEqual(scheduled.sort(), ["seed-i8", "seed-nas"]);
  assert.deepEqual(result.scheduled.map(r => r.brand).sort(), ["i8", "nas"]);
  assert.deepEqual(unexpected, []);
});

test("manual ABL review still reaches approve, block and revise endpoints", async () => {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: JSON.parse(String(init?.body || "{}")) });
    if (path.endsWith("threads_claim_direct_revision")) return json({ message: "test claim boundary" }, 400);
    return json({ ok: true });
  }) as typeof fetch;
  const base = { queueId: "00000000-0000-4000-8000-000000000001", token: "x".repeat(32) };
  await applyThreadsReview({ ...base, action: "approve" });
  await applyThreadsReview({ ...base, action: "block" });
  await assert.rejects(applyThreadsReview({ ...base, action: "revise", feedback: "請補清楚場景" }), /test claim boundary/u);
  assert.deepEqual(calls.slice(0, 2).map(c => c.body.p_action), ["approve", "block"]);
  assert.ok(calls[2].path.endsWith("threads_claim_direct_revision"));
});
