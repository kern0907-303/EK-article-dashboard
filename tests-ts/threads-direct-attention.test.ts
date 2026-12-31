import assert from "node:assert/strict";
import { collectAttention } from "../src/lib/needs-attention";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
const runId = "11111111-1111-4111-8111-111111111111";
const queueId = "22222222-2222-4222-8222-222222222222";
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/threads_direct_daily_runs")) return Response.json([{
    id: runId, queue_id: queueId, brand: "nas", posting_date: "2026-12-30",
    final_content: "直發全文", original_content: "直發全文", review_status: "delivery_failed",
    error_reason: "通知重送已達三晚上限：cause.code=ETIMEDOUT", notified_at: null,
    qa_json: { final_severity: "pass" }, created_at: "2026-12-20T00:00:00.000Z",
  }]);
  if (url.pathname.endsWith("/social_publish_queue")) return Response.json([{ id: queueId, scheduled_at: "2026-12-30T22:10:00.000Z", experiment_json: {} }]);
  return Response.json([]);
}) as typeof fetch;

void (async () => {
  try {
    const { items } = await collectAttention();
    const item = items.find((row) => row.source === "threads_run");
    assert.ok(item, "通知三晚失敗的直發應進待處理清單");
    assert.equal(item?.canRetry, false, "達三晚上限不提供同一顆自動重試按鈕");
    assert.match(item?.reason || "", /三晚上限/u);
    console.log("threads-direct-attention tests passed");
  } finally {
    globalThis.fetch = originalFetch;
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
