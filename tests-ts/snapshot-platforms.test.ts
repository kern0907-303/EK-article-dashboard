import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";

const publishedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
const snapshots = [
  { queue_id: "queue-thread", platform: "threads" as const, post_id: "post-thread", brand: "abl", published_at: publishedAt, source_synced_at: new Date().toISOString(), views: 120, reader_replies: 3 },
  { queue_id: "queue-facebook", platform: "facebook" as const, post_id: "post-facebook", brand: "abl", published_at: publishedAt, source_synced_at: new Date().toISOString(), views: 240, reader_replies: 5 },
];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  const table = url.pathname.split("/").pop() || "";
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });

  if (table === "social_publish_queue") {
    return json([{ id: "queue-thread", platform: "threads", brand: "abl", job_id: "job-thread", result: { postId: "post-thread" }, sent_at: publishedAt }]);
  }
  if (table === "publish_queue") {
    return json([{ id: "queue-facebook", brand_id: "abl", results: [{ ok: true, fbPostId: "post-facebook" }], sent_at: publishedAt }]);
  }
  if (table === "post_snapshots") return json(snapshots);
  if (table === "auto_pipeline_jobs") {
    const query = url.search;
    if (query.includes("queue-facebook")) return json([{ id: "job-facebook", brand_id: "abl", prompt: "【本篇結構型】J1", queue_id: "queue-facebook" }]);
    if (query.includes("job-thread")) return json([{ id: "job-thread", brand_id: "abl", prompt: "【本篇結構型】J3", queue_id: null }]);
    return json([]);
  }
  if (table === "analytics_events") return json([]);
  return json([]);
}) as typeof fetch;

async function main() {
  const { filterExperimentSnapshots, isExperimentPlatform } = await import("../src/lib/experiment-server");
  const experimentRows = filterExperimentSnapshots(snapshots);
  assert.equal(isExperimentPlatform("threads"), true);
  assert.equal(isExperimentPlatform("facebook"), false);
  assert.deepEqual(experimentRows.map((row) => row.platform), ["threads"], "Facebook 不進實驗計算快照");

  const { GET } = await import("../src/app/api/post-performance/route");
  const response = await GET();
  assert.equal(response.status, 200);
  const body = await response.json() as { success: boolean; posts: Array<{ platform: string; postId: string }> };
  assert.equal(body.success, true);
  assert.deepEqual(body.posts.map((post) => post.platform).sort(), ["facebook", "threads"], "逐篇成效同時保留 Facebook 與 Threads");
  assert.equal(body.posts.length, 2);
  console.log("snapshot-platforms tests passed");
}

main().catch((error) => { console.error(error); process.exit(1); });
