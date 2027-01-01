import { scheduledCards } from "@/lib/draft-desk";
import { db, deskError } from "@/lib/draft-desk-server";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const tab = new URL(req.url).searchParams.get("tab") || "draft";
    const fields = "id,status,first_sentence,image_thumb_url,suggested_at";
    const base = "post_drafts?brand_id=eq.abl&";
    if (tab === "counts") {
      const [draft, scheduled, missing] = await Promise.all([
        db(base + "status=in.(draft,rework)&select=id", "HEAD", undefined, "count=exact"),
        db(base + "status=eq.scheduled&publish_queue.status=in.(pending,sending,failed)&select=id,publish_queue!inner(id)", "HEAD", undefined, "count=exact"),
        db(base + "status=eq.scheduled&queue_id=is.null&select=id", "HEAD", undefined, "count=exact"),
      ]);
      const total = (v: unknown) => Number(String(v).split("/")[1]) || 0;
      return Response.json({ draft: total(draft), scheduled: total(scheduled) + total(missing) });
    }
    if (tab === "draft") {
      const path = base + "status=in.(draft,rework)&select=" + fields + "&order=updated_at.desc&limit=30";
      const rows = await db(path);
      const count = await db(base + "status=in.(draft,rework)&select=id", "HEAD", undefined, "count=exact");
      return Response.json({ rows, count: Number(String(count).split("/")[1]) || rows.length });
    }
    if (tab === "scheduled") {
      const linked = base + "status=eq.scheduled&publish_queue.status=in.(pending,sending,failed)";
      // Limit each group in the same order used by the final list.
      const select = "&select=" + fields + ",queue_id,publish_queue!inner(id,status,scheduled_at,error)&order=publish_queue(scheduled_at).asc.nullslast&limit=30";
      const [failed, missing, active, count, missingCount] = await Promise.all([
        db(base + "status=eq.scheduled&publish_queue.status=eq.failed" + select),
        db(base + "status=eq.scheduled&queue_id=is.null&select=" + fields + "&order=suggested_at.asc.nullslast&limit=30"),
        db(base + "status=eq.scheduled&publish_queue.status=in.(pending,sending)" + select),
        db(linked + "&select=id,publish_queue!inner(id)", "HEAD", undefined, "count=exact"),
        db(base + "status=eq.scheduled&queue_id=is.null&select=id", "HEAD", undefined, "count=exact"),
      ]);
      const total = (v: unknown) => Number(String(v).split("/")[1]) || 0;
      return Response.json({ rows: scheduledCards([...failed, ...missing, ...active]).slice(0,30),
        count: total(count) + total(missingCount) });
    }
    return Response.json({ error: "頁籤不正確" }, { status: 400 });
  } catch (e) { return deskError(e); }
}
