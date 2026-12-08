import { NextResponse } from "next/server";
import { pipelineDb } from "@/lib/auto-pipeline-server";

export const dynamic = "force-dynamic";

type SeedRow = {
  id: string; brand: string; structure_type: string; source_threads_queue_id: string;
  source_threads_post_id: string; source_published_at: string; source_72h_views: number | null;
  source_reader_replies: number | null; qualifies_by_views: boolean; qualifies_by_reader_replies: boolean;
  draft_content: string | null; status: string; fb_queue_id: string | null; scheduled_at: string | null; created_at: string;
};
type FbQueueRow = { id: string; status: string; scheduled_at: string; sent_at: string | null; results: unknown };
type SnapshotRow = { queue_id: string | null; post_id: string; observed_at: string; views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null };

function idList(ids: string[]): string {
  return `(${ids.map((id) => encodeURIComponent(id)).join(",")})`;
}

function fbPostId(results: unknown): string | null {
  if (!Array.isArray(results)) return null;
  const success = results.find((item) => item && typeof item === "object" && (item as Record<string, unknown>).ok === true && (item as Record<string, unknown>).fbPostId);
  return success ? String((success as Record<string, unknown>).fbPostId) : null;
}

export async function GET() {
  try {
    const seeds = await pipelineDb<SeedRow[]>("threads_fb_seed_drafts", "is_test=eq.false&order=created_at.desc&limit=200&select=id,brand,structure_type,source_threads_queue_id,source_threads_post_id,source_published_at,source_72h_views,source_reader_replies,qualifies_by_views,qualifies_by_reader_replies,draft_content,status,fb_queue_id,scheduled_at,created_at");
    if (!seeds.length) return NextResponse.json({ success: true, rows: [] });
    const fbQueueIds = Array.from(new Set(seeds.map((row) => row.fb_queue_id).filter((id): id is string => !!id)));
    const sourceQueueIds = Array.from(new Set(seeds.map((row) => row.source_threads_queue_id)));
    const [fbQueues, threadSnapshots, fbSnapshots] = await Promise.all([
      fbQueueIds.length ? pipelineDb<FbQueueRow[]>("publish_queue", `id=in.${idList(fbQueueIds)}&select=id,status,scheduled_at,sent_at,results`) : Promise.resolve([]),
      sourceQueueIds.length ? pipelineDb<SnapshotRow[]>("post_snapshots", `queue_id=in.${idList(sourceQueueIds)}&platform=eq.threads&order=observed_at.desc&select=queue_id,post_id,observed_at,views,reach,likes,comments,shares&limit=2000`) : Promise.resolve([]),
      fbQueueIds.length ? pipelineDb<SnapshotRow[]>("post_snapshots", `queue_id=in.${idList(fbQueueIds)}&platform=eq.facebook&order=observed_at.desc&select=queue_id,post_id,observed_at,views,reach,likes,comments,shares&limit=2000`) : Promise.resolve([]),
    ]);
    const queueById = new Map(fbQueues.map((row) => [row.id, row]));
    const firstSnapshotByQueue = (rows: SnapshotRow[]) => {
      const map = new Map<string, SnapshotRow>();
      for (const row of rows) if (row.queue_id && !map.has(row.queue_id)) map.set(row.queue_id, row);
      return map;
    };
    const threadByQueue = firstSnapshotByQueue(threadSnapshots);
    const fbByQueue = firstSnapshotByQueue(fbSnapshots);
    const rows = seeds.map((seed) => {
      const queue = seed.fb_queue_id ? queueById.get(seed.fb_queue_id) : undefined;
      const fbSnapshot = seed.fb_queue_id ? fbByQueue.get(seed.fb_queue_id) : undefined;
      const threadSnapshot = threadByQueue.get(seed.source_threads_queue_id);
      return {
        id: seed.id,
        brand: seed.brand,
        structureType: seed.structure_type,
        status: queue?.status || seed.status,
        threads: {
          postId: seed.source_threads_post_id,
          publishedAt: seed.source_published_at,
          views72h: seed.source_72h_views,
          readerReplies: seed.source_reader_replies,
          latestViews: threadSnapshot?.views ?? null,
          qualifiesByViews: seed.qualifies_by_views,
          qualifiesByReaderReplies: seed.qualifies_by_reader_replies,
        },
        facebook: {
          queueId: seed.fb_queue_id,
          postId: queue ? fbPostId(queue.results) : null,
          status: queue?.status || seed.status,
          scheduledAt: queue?.scheduled_at || seed.scheduled_at,
          sentAt: queue?.sent_at || null,
          views: fbSnapshot?.views ?? null,
          reach: fbSnapshot?.reach ?? null,
          likes: fbSnapshot?.likes ?? null,
          comments: fbSnapshot?.comments ?? null,
          shares: fbSnapshot?.shares ?? null,
        },
        createdAt: seed.created_at,
      };
    });
    return NextResponse.json({ success: true, rows });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "種子成效讀取失敗" }, { status: 500 });
  }
}
