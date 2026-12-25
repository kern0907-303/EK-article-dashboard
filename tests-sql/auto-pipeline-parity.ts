// 只由隔離 PostgreSQL 測試腳本呼叫。
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { duplicatesToCancel, type SocialRowLite } from "../src/lib/social-dedupe";
import { planRedo, fbStillUsable } from "../src/lib/auto-redo";

if (!process.env.PGHOST?.startsWith("/") || process.env.PGDATABASE !== "postgres") {
  throw new Error("只允許隔離測試的 Unix socket");
}
const sql = (query: string) => execFileSync("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
const literal = (v: unknown) => v == null ? "null" : "'" + String(v).replace(/'/g, "''") + "'";
const uuid = (n: number) => "00000000-0000-0000-0000-" + n.toString(16).padStart(12, "0");
let seed = 271828;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
const now = Date.now();
const at = (minutes: number) => new Date(now + minutes * 60000).toISOString();
type Row = SocialRowLite & { scheduled_at: string; error: string | null };
type Job = { id: string; queue_id: string; status: string; social_results: any };
type Master = { id: string; status: string; scheduled_at: string; page: string; article_id: string };
let checks = 0;
for (const mode of ["dedupe", "redo"] as const) {
  for (let iteration = 0; iteration < 100; iteration++) {
    const jobs: Job[] = Array.from({length: 3}, (_, i) => ({
      id: uuid(i + 1), queue_id: uuid(i + 10), status: "scheduled",
      social_results: {auto_redo: pick([[], ["instagram"], ["threads"]])},
    }));
    const masters: Master[] = jobs.map((j, i) => ({
      id: j.queue_id, status: pick(["pending", "pending", "sent"]),
      scheduled_at: at(pick([10, 40, 120])), page: pick(["fb_nas", "fb_abl", "bad"]),
      article_id: pick(["a", "b", "c"]),
    }));
    const rows: Row[] = Array.from({length: 8}, (_, i) => ({
      id: uuid(i + 100), job_id: pick([null, ...jobs.map(j => j.id)]),
      article_id: pick([null, "", "a", "b", "c"]), brand: pick(["nas", "abl", " NAS ", "\u00a0NAS\t"]),
      platform: pick(["instagram", "threads", "facebook"]),
      status: mode === "dedupe" ? pick(["pending","pending","sent","sending","failed","cancelled"]) : pick(["cancelled","cancelled","failed"]),
      error: pick([null, "編輯 AI 退稿", "其他原因"]),
      scheduled_at: at(pick([-22000, -1600, -100, 10, 120])),
      created_at: at(pick([-200, -100, -100, 0])),
    }));
    const multi = mode === "redo" && pick([true, false]), ig = pick([true, false]);
    let expected = false;
    if (mode === "dedupe") {
      const initial = rows.filter(r => r.status === "pending" && r.scheduled_at >= at(-1440))
        .sort((a,b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id)).slice(0,1000);
      const jobIds = new Set(initial.map(r => r.job_id).filter(Boolean));
      const articleIds = new Set(initial.map(r => r.article_id).filter(Boolean));
      const all = rows.filter(r => initial.includes(r) || (r.status !== "cancelled" &&
        ((r.job_id && jobIds.has(r.job_id)) || (r.article_id && articleIds.has(r.article_id)))));
      const bound = Object.fromEntries(jobs.filter(j => jobIds.has(j.id)).map(j => [j.id, masters.find(m => m.id === j.queue_id)?.article_id]));
      const cancel = new Set(duplicatesToCancel(all, bound));
      expected = initial.some(r => cancel.has(r.id));
    } else {
      const recent = rows.filter(r => r.status === "cancelled" && r.scheduled_at >= at(-20160))
        .sort((a,b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id)).slice(0,100);
      expected = multi && recent.some(r => {
        const j = jobs.find(j => j.id === r.job_id);
        const m = masters.find(m => m.id === j?.queue_id);
        return Boolean(r.error?.includes("編輯 AI") && j && m &&
          ["fb_nas","fb_abl","fb_i8"].includes(m.page) && fbStillUsable(m.status, m.scheduled_at, now) &&
          planRedo(rows.filter(s => s.job_id === j.id), j.social_results.auto_redo)
            .some(p => p !== "instagram" || ig));
      });
    }
    const jobValues = jobs.map(j => `(${literal(j.id)},'scheduled',now(),${literal(j.queue_id)},${literal(JSON.stringify(j.social_results))}::jsonb)`).join(",");
    const masterValues = masters.map(m => `(${literal(m.id)},${literal(m.status)},${literal(m.scheduled_at)},array[${literal(m.page)}],${literal(m.article_id)})`).join(",");
    const rowValues = rows.map(r => `(${[r.id,r.job_id,r.article_id,r.brand,r.platform,r.status,r.error,r.scheduled_at,r.created_at].map(literal).join(",")})`).join(",");
    const actual = sql(`truncate social_publish_queue,auto_pipeline_jobs,publish_queue;
      insert into auto_pipeline_jobs values ${jobValues};
      insert into publish_queue values ${masterValues};
      insert into social_publish_queue values ${rowValues};
      select auto_pipeline_tick_has_work(${multi},${ig});`) === "t";
    if (actual !== expected) console.error(JSON.stringify({ mode, iteration, jobs, masters, rows, multi, ig, actual, expected }));
    assert.equal(actual, expected, `${mode} 第 ${iteration} 組`);
    checks++;
  }
}
console.log(`SQL 與 TypeScript 隨機對照 ${checks} 組通過`);
