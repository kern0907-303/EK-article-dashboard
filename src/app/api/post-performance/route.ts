import { openingPerformanceSummary } from "@/lib/experiment-server";
import { NextResponse } from "next/server";
import { pipelineDb } from "@/lib/auto-pipeline-server";
import { classifyDialogue } from "@/lib/draft-desk";
import { fbResultsContain } from "@/lib/post-attribution";
import type { SnapshotPlatform } from "@/lib/experiment-server";
import { readStructureTag, STRUCTURE_UNSPECIFIED } from "@/data/skills/recipe-genres";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 30;
const idList = (ids: string[]) => ids.map((id) => encodeURIComponent(id)).join(",");

interface SocialQueueRow {
  id: string;
  platform: "threads" | "instagram";
  brand: string;
  job_id: string | null;
  article_id: string | null;
  result: { postId?: string } | null;
  sent_at: string | null;
}
interface FacebookQueueRow {
  id: string;
  brand_id: string;
  results: unknown;
  article_id: string | null;
  error: string | null;
  sent_at: string | null;
}
interface JobRow { id: string; brand_id: string; prompt: string | null; queue_id: string | null }
interface DirectRunRow { queue_id: string; brand: string | null; structure_type: string | null; qa_json: Record<string, unknown> | null }
interface SnapshotRow {
  queue_id: string | null;
  platform: SnapshotPlatform;
  post_id: string;
  brand: string;
  published_at: string;
  source_synced_at: string;
  views: number | null;
  reader_replies: number | null;
}
interface EventRow { utm_campaign: string | null; utm_source: string | null }

function nearestViews(rows: SnapshotRow[], publishedAt: string, targetHours: number): number | null {
  const publishedMs = Date.parse(publishedAt);
  const targetMs = publishedMs + targetHours * 60 * 60 * 1000;
  const nearest = rows
    .filter((row) => typeof row.views === "number" && Number.isFinite(Date.parse(row.source_synced_at)))
    .map((row) => ({ row, delta: Math.abs(Date.parse(row.source_synced_at) - targetMs) }))
    .filter(({ delta }) => delta <= 36 * 60 * 60 * 1000)
    .sort((a, b) => a.delta - b.delta)[0];
  return nearest?.row.views ?? null;
}

async function loadJobs(ids: string[], column: "id" | "queue_id"): Promise<JobRow[]> {
  const rows: JobRow[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    if (!chunk.length) continue;
    rows.push(...await pipelineDb<JobRow[]>(
      "auto_pipeline_jobs",
      `${column}=in.(${idList(chunk)})&select=id,brand_id,prompt,queue_id&limit=1000`,
    ));
  }
  return rows;
}

async function loadEvents(jobIds: string[], since: string): Promise<EventRow[]> {
  const rows: EventRow[] = [];
  for (let i = 0; i < jobIds.length; i += 50) {
    const chunk = jobIds.slice(i, i + 50);
    if (!chunk.length) continue;
    rows.push(...await pipelineDb<EventRow[]>(
      "analytics_events",
      `site_id=eq.insights&event_name=eq.page_view&created_at=gte.${encodeURIComponent(since)}&utm_campaign=in.(${idList(chunk)})&select=utm_campaign,utm_source&limit=10000`,
    ));
  }
  return rows;
}

export async function GET() {
  try {
    const since = new Date(Date.now() - LOOKBACK_DAYS * DAY_MS).toISOString();
    const [social, facebook, snapshots] = await Promise.all([
      pipelineDb<SocialQueueRow[]>("social_publish_queue", `status=eq.sent&sent_at=gte.${encodeURIComponent(since)}&select=id,platform,brand,job_id,article_id,result,sent_at&order=sent_at.desc&limit=2000`),
      pipelineDb<FacebookQueueRow[]>("publish_queue", `status=in.(sent,partial)&sent_at=gte.${encodeURIComponent(since)}&select=id,brand_id,results,sent_at,article_id,error&order=sent_at.desc&limit=2000`),
      pipelineDb<SnapshotRow[]>("post_snapshots", `published_at=gte.${encodeURIComponent(since)}&select=queue_id,platform,post_id,brand,published_at,source_synced_at,views,reader_replies&order=source_synced_at.asc&limit=10000`),
    ]);

    const draftLinks = await pipelineDb<Array<{ queue_id: string | null; social_queue_id: string | null; first_sentence: string }>>(
      "post_drafts", "brand_id=eq.abl&select=queue_id,social_queue_id,first_sentence&limit=10000"
    ).catch(() => []);
    const draftTitles = new Map(draftLinks.filter(r => r.queue_id).map(row => [row.queue_id!, row.first_sentence]));
    const threadTitles = new Map(draftLinks.filter(r => r.social_queue_id).map(row => [row.social_queue_id!, row.first_sentence]));
    const linkedDrafts = new Set([...draftTitles.keys(), ...threadTitles.keys()]);
    const socialJobIds = [...new Set(social.map((row) => row.job_id).filter((id): id is string => Boolean(id)))];
    const fbQueueIds = [...new Set(facebook.map((row) => row.id))];
    const [socialJobs, fbJobs] = await Promise.all([
      loadJobs(socialJobIds, "id"),
      loadJobs(fbQueueIds, "queue_id"),
    ]);
    const directQueueIds = social.filter((row) => row.platform === "threads" && !row.job_id).map((row) => row.id);
    const directRuns = directQueueIds.length
      ? await pipelineDb<DirectRunRow[]>("threads_direct_daily_runs", `queue_id=in.(${idList(directQueueIds)})&select=queue_id,brand,structure_type,qa_json&limit=2000`)
      : [];
    const directByQueue = new Map(directRuns.map((run) => [run.queue_id, run]));
    const jobsById = new Map(socialJobs.map((job) => [job.id, job]));
    const jobsByQueue = new Map(fbJobs.filter((job) => job.queue_id).map((job) => [String(job.queue_id), job]));
    const jobIds = [...new Set([...socialJobs, ...fbJobs].map((job) => job.id))];
    const events = await loadEvents(jobIds, since);
    const clicks = new Map<string, number>();
    for (const event of events) {
      if (!event.utm_campaign || !event.utm_source) continue;
      const key = `${event.utm_campaign}|${event.utm_source.toLowerCase()}`;
      clicks.set(key, (clicks.get(key) || 0) + 1);
    }

    const result: Record<string, unknown>[] = [];
    for (const queue of social) {
      const postId = queue.result?.postId ? String(queue.result.postId) : "";
      if (!postId) continue;
      const postSnapshots = snapshots.filter((row) => row.queue_id === queue.id && row.platform === queue.platform && row.post_id === postId);
      const job = queue.job_id ? jobsById.get(queue.job_id) : undefined;
      const direct = !queue.job_id ? directByQueue.get(queue.id) : undefined;
      const publishedAt = postSnapshots[0]?.published_at || queue.sent_at;
      if (!publishedAt) continue;
      const latest = postSnapshots.at(-1);
      const jobId = job?.id || queue.job_id;
      result.push({
        queueId: queue.id, postId, brand: queue.brand, platform: queue.platform, publishedAt,
        genre: direct ? "Threads 直發" : "未記錄",
        group: queue.brand === "abl" && queue.platform === "threads"
          ? (classifyDialogue(queue.id, queue.article_id, linkedDrafts) ? "真實對話文" : "舊的自動稿")
          : direct ? "直發" : "未記錄",
        title: threadTitles.get(queue.id) || null,
        structureType: direct?.structure_type || (job?.prompt ? (readStructureTag(job.prompt) || STRUCTURE_UNSPECIFIED) : "未記錄"),
        hookType: direct ? (typeof direct.qa_json?.hook_id === "string" ? direct.qa_json.hook_id : "未記錄") : "未記錄",
        methodVersion: direct ? (typeof direct.qa_json?.threads_method_version === "string" ? direct.qa_json.threads_method_version : "未記錄") : "未記錄",
        views72h: nearestViews(postSnapshots, publishedAt, 72),
        views7d: nearestViews(postSnapshots, publishedAt, 168),
        readerReplies: latest?.reader_replies ?? null,
        websiteClicks: jobId ? (clicks.get(`${jobId}|${queue.platform}`) || 0) : null,
      });
    }

    for (const queue of facebook) {
      const job = jobsByQueue.get(queue.id);
      const results = Array.isArray(queue.results) ? queue.results : [];
      for (const item of results) {
        const value = item as { ok?: unknown; fbPostId?: unknown };
        const postId = String(value?.fbPostId || "");
        if (value?.ok !== true || !postId) continue;
        const postSnapshots = snapshots.filter((row) => row.queue_id === queue.id && row.platform === "facebook" && row.post_id === postId);
        const publishedAt = postSnapshots[0]?.published_at || queue.sent_at;
        if (!publishedAt) continue;
        const latest = postSnapshots.at(-1);
        const jobId = job?.id || null;
        result.push({
          queueId: queue.id, postId, brand: queue.brand_id, platform: "facebook", publishedAt,
          genre: null, group: queue.brand_id === "abl" ? (classifyDialogue(queue.id, queue.article_id, linkedDrafts) ? "真實對話文" : "舊的自動稿") : "對照組",
          title: draftTitles.get(queue.id) || null, commentFailed: Boolean(queue.error),
          structureType: job?.prompt ? (readStructureTag(job.prompt) || STRUCTURE_UNSPECIFIED) : STRUCTURE_UNSPECIFIED,
          views72h: nearestViews(postSnapshots, publishedAt, 72),
          views7d: nearestViews(postSnapshots, publishedAt, 168),
          readerReplies: latest?.reader_replies ?? null,
          websiteClicks: jobId ? (clicks.get(`${jobId}|facebook`) || 0) : null,
        });
      }
    }

    result.sort((a, b) => Date.parse(String(b.publishedAt)) - Date.parse(String(a.publishedAt)));
    const openingExperiments = await openingPerformanceSummary().catch(() => null);
    return NextResponse.json({ success: true, generatedAt: new Date().toISOString(), posts: result, openingExperiments });
  } catch (error) {
    const message = error instanceof Error ? error.message : "逐篇成效查詢失敗";
    console.error("[post-performance] query failed:", message.slice(0, 240));
    return NextResponse.json({ success: false, error: "逐篇成效暫時無法讀取" }, { status: 502 });
  }
}
