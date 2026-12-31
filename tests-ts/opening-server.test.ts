import assert from "node:assert/strict";
import { test } from "node:test";
import { runOpeningExperiments, resolveThreadsOpening } from "@/lib/experiment-server";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
process.env.OPENING_EXPERIMENT_ENABLED = "true";
const now = new Date("2026-12-27T12:00:00Z");
const history = ["nas","abl","i8"].flatMap(brand => [
  {id:brand+"1",brand,variable:"structure",arm_a:"story_open",arm_b:"question_open",status:"inconclusive"},
  {id:brand+"2",brand,variable:"structure",arm_a:"story_open",arm_b:"claim_open",status:"inconclusive"},
  {id:brand+"3",brand,variable:"genre",arm_a:"breakdown",arm_b:"stance",status:"inconclusive"},
]);
let rows: any[] = [];
let writes: any[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input)), table = url.pathname.split("/").pop(), method = init?.method || "GET";
  const json = (x: unknown, status=200) => new Response(JSON.stringify(x),{status,headers:{"Content-Type":"application/json"}});
  if (method === "GET") return json(table === "experiments" ? [...rows,...history] : []);
  const body = JSON.parse(String(init?.body || "{}")); writes.push({table,method,body});
  if (table !== "experiments") return json([]);
  if (method === "POST") { const row = {...body,id:"new"+rows.length}; rows.push(row); return json([row],201); }
  const id = url.searchParams.get("id")?.replace("eq.","");
  const row = rows.find(r=>r.id===id); if (!row) return json([]);
  Object.assign(row,body); return json([row]);
}) as typeof fetch;
test("disabled lifecycle performs no writes", async () => {
  process.env.OPENING_EXPERIMENT_ENABLED="false"; writes=[];
  assert.deepEqual(await runOpeningExperiments(now),{enabled:false});
  assert.equal(await resolveThreadsOpening("nas",now.toISOString()),null);
  assert.equal(writes.length,0); process.env.OPENING_EXPERIMENT_ENABLED="true";
});
test("starts one round per brand, repeated calls do not duplicate, version change restarts same pair", async () => {
  rows=[]; writes=[];
  await runOpeningExperiments(now);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>r.brand).sort(),["i8","nas"]);
  assert.ok(rows.every(r=>r.arm_a==="reader_words" && r.arm_b==="scene"));
  await runOpeningExperiments(now);
  assert.equal(rows.length,2);
  rows[0].decision_note="old-version";
  await runOpeningExperiments(now);
  assert.equal(rows[0].status,"cancelled");
  assert.equal(rows.length,3);
  assert.equal(rows[2].arm_a,"reader_words"); assert.equal(rows[2].arm_b,"scene");
});
