import { scheduledCards } from "@/lib/draft-desk";
import { db, deskError } from "@/lib/draft-desk-server";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const tab = new URL(req.url).searchParams.get("tab") || "draft";
    const fields = "id,status,first_sentence,image_thumb_url,suggested_at";
    const base = "post_drafts?brand_id=eq.abl&";
    const scheduled = base + "status=eq.scheduled&";
    const fbActive = "publish_queue.status=in.(pending,sending,failed)";
    const fbDone = "publish_queue.status=in.(sent,partial)";
    const threadsActive = "threads_queue.status=in.(pending,sending,failed)";
    const select = "&select=" + fields + ",queue_id,publish_queue!inner(id,status,scheduled_at,error),threads_queue:social_publish_queue(id,status,scheduled_at,error,post_url)";
    const selectThreadsInner = select.replace("threads_queue:social_publish_queue(", "threads_queue:social_publish_queue!inner(");
    const count = (path: string) => db(path, "HEAD", undefined, "count=exact");
    const total = (v: unknown) => Number(String(v).split("/")[1]) || 0;
    const countPaths = [
      scheduled + fbActive + "&select=id,publish_queue!inner(id)",
      scheduled + "queue_id=is.null&select=id",
      scheduled + fbDone + "&" + threadsActive + "&select=id,publish_queue!inner(id),threads_queue:social_publish_queue!inner(id)",
    ];
    if (tab === "counts") {
      const [draft, ...rest] = await Promise.all([
        count(base + "status=in.(draft,rework)&select=id"), ...countPaths.map(count),
      ]);
      return Response.json({ draft: total(draft), scheduled: rest.reduce<number>((sum, v) => sum + total(v), 0) });
    }
    if (tab === "draft") {
      const rows = await db(base + "status=in.(draft,rework)&select=" + fields + "&order=updated_at.desc&limit=30");
      const n = await count(base + "status=in.(draft,rework)&select=id");
      return Response.json({ rows, count: total(n) || rows.length });
    }
    if (tab === "scheduled") {
      const [fbFailed, missing, threadFailed, fbActiveRows, threadRows, ...counts] = await Promise.all([
        db(scheduled + "publish_queue.status=eq.failed" + select + "&order=publish_queue(scheduled_at).asc.nullslast&limit=30"),
        db(scheduled + "queue_id=is.null&select=" + fields + ",queue_id&order=suggested_at.asc.nullslast&limit=30"),
        db(scheduled + "threads_queue.status=eq.failed" + selectThreadsInner + "&order=threads_queue(scheduled_at).asc.nullslast&limit=30"),
        db(scheduled + "publish_queue.status=in.(pending,sending)" + select + "&order=publish_queue(scheduled_at).asc.nullslast&limit=30"),
        db(scheduled + fbDone + "&" + threadsActive + selectThreadsInner + "&order=threads_queue(scheduled_at).asc.nullslast&limit=30"),
        ...countPaths.map(count),
      ]);
      const unique = [...new Map([...fbFailed, ...missing, ...threadFailed, ...fbActiveRows, ...threadRows]
        .map(row => [row.id, row])).values()];
      return Response.json({ rows: scheduledCards(unique).slice(0,30),
        count: counts.reduce<number>((sum, v) => sum + total(v), 0) });
    }
    return Response.json({ error: "頁籤不正確" }, { status: 400 });
  } catch (e) { return deskError(e); }
}
