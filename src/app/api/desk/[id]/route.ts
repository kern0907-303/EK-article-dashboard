import { db, deskError, DeskError, getDraft, patchDraft, uuid, allowedImage, validateCopy, validateThreadsCopy, websitePayload, validateExtraImages } from "@/lib/draft-desk-server";
import { DRAFT_CONFLICT, QUEUE_BUSY, queueCopy, type Draft } from "@/lib/draft-desk";
import { QUEUE_MIN_LEAD_MS, QUEUE_MAX_LEAD_MS } from "@/lib/publish-queue";
import { backfillThumb } from "@/lib/draft-desk-images";

type Context = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
// RPC returns the draft row without its related queue. Read the committed state.
async function queueResult(id: string) {
  const draft = await getDraft(id);
  return Response.json({ draft, queue_id: draft.queue_id });
}
export async function GET(_req: Request, ctx: Context) {
  try {
    const id = (await ctx.params).id;
    const draft = await getDraft(id);
    if (draft.image_url && !draft.image_thumb_url) {
      try { return Response.json(await backfillThumb(id)); } catch { /* 原圖無法讀取時保留稿件 */ }
    }
    return Response.json(draft);
  }
  catch (e) { return deskError(e); }
}
export async function PATCH(req: Request, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const b = await req.json();
    const changes: Record<string, unknown> = {};
    if (b.threadsOnly !== true) {
      if (typeof b.content === "string" && b.content.trim()) changes.content = b.content;
      else throw new DeskError("內文不能空白");
    }
    if (b.opening_index === null || (Number.isInteger(b.opening_index) && b.opening_index >= 0 && b.opening_index <= 2))
      changes.opening_index = b.opening_index;
    if (b.applyOpening === true && Number.isInteger(b.opening_index)) {
      const d = await getDraft(id);
      const opening = d.openings[b.opening_index];
      if (typeof opening === "string") changes.opening_reference = opening.trim().replace(/\r\n?/g,"\n");
    }
    if (b.image_url === null || allowedImage(b.image_url)) changes.image_url = b.image_url;
    if (b.image_thumb_url === null || allowedImage(b.image_thumb_url)) changes.image_thumb_url = b.image_thumb_url;
    if (b.candidate_image_url === null || allowedImage(b.candidate_image_url)) changes.candidate_image_url = b.candidate_image_url;
    if (b.candidate_thumb_url === null || allowedImage(b.candidate_thumb_url)) changes.candidate_thumb_url = b.candidate_thumb_url;
    if (b.suggested_at === null || (typeof b.suggested_at === "string" && Number.isFinite(Date.parse(b.suggested_at))))
      changes.suggested_at = b.suggested_at;
    if (typeof b.also_website === "boolean") changes.also_website = b.also_website;
    if (b.threads_content === null || typeof b.threads_content === "string") changes.threads_content = b.threads_content;
    if (b.threads_at === null || (typeof b.threads_at === "string" && Number.isFinite(Date.parse(b.threads_at)))) changes.threads_at = b.threads_at;
    if (typeof b.also_threads === "boolean") changes.also_threads = b.also_threads;
    if (typeof b.rework_note === "string" || b.rework_note === null) changes.rework_note = b.rework_note;
    if (b.extra_images !== undefined) changes.extra_images = validateExtraImages(b.extra_images);
    const threadsOnly = b.threadsOnly === true;
    if (threadsOnly) {
      const draft = await getDraft(id);
      if (draft.status === "archived" || ["sending","sent"].includes(draft.threads_queue?.status || ""))
        throw new DeskError(QUEUE_BUSY, 409);
    }
    return Response.json(await patchDraft(id, b.revision, threadsOnly ? Object.fromEntries(
      Object.entries(changes).filter(([key]) => ["threads_content", "threads_at", "also_threads"].includes(key))
    ) : changes, !threadsOnly));
  } catch (e) { return deskError(e); }
}
export async function POST(req: Request, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const b = await req.json();
    const d = await getDraft(id);
    const action = b.action;
    if (action === "schedule" && d.queue?.status === "pending" && d.status === "scheduled")
      return Response.json({ draft: d, queue_id: d.queue_id });
    if (!Number.isSafeInteger(b.revision) || d.revision !== b.revision) throw new DeskError(DRAFT_CONFLICT, 409);
    if (action === "rework") {
      const row = await patchDraft(id, b.revision, { status: "rework", rework_note: String(b.note || "").slice(0,4000) });
      return Response.json(row);
    }
    if (action === "undo_rework") {
      if (d.status !== "rework") throw new DeskError(DRAFT_CONFLICT, 409);
      return Response.json(await patchDraft(id, b.revision, { status: "draft", rework_note: null }));
    }
    if (action === "archive_unknown") {
      await db("rpc/draft_desk_action", "POST", {
        p_id: id, p_revision: b.revision, p_action: action, p_confirm_unknown: b.confirmUnknown === true,
      });
      return await queueResult(id);
    }
    if (action === "cancel" || action === "threads_cancel") {
      await db("rpc/draft_desk_action", "POST", {
        p_id: id, p_revision: b.revision, p_action: action,
      });
      return await queueResult(id);
    }
    const threadsOnly = action === "threads_schedule" || action === "threads_edit";
    if (!threadsOnly && !["validate","schedule","edit"].includes(action)) throw new DeskError("不支援的操作");
    const raw = typeof b.content === "string" ? b.content : d.content;
    const cleaned = threadsOnly ? raw : validateCopy(raw, b.force === true);
    if (action === "validate") return Response.json({ content: cleaned });
    if (!threadsOnly && cleaned !== raw && b.acceptNormalized !== true)
      throw new DeskError("臉書檢查會修改文字，請先確認", 422, { normalized: cleaned, platform: "facebook" });
    const threadsRaw = typeof b.threads_content === "string" ? b.threads_content : d.threads_content || "";
    const alsoThreads = typeof b.also_threads === "boolean" ? b.also_threads : d.also_threads;
    const wantThreads = threadsOnly || (alsoThreads && Boolean(threadsRaw.trim()));
    const threadsClean = wantThreads ? validateThreadsCopy(threadsRaw, b.forceThreads === true) : threadsRaw;
    if (wantThreads && threadsClean !== threadsRaw && b.acceptThreadsNormalized !== true)
      throw new DeskError("Threads 短版檢查會修改文字，請先確認", 422, { normalized: threadsClean, platform: "threads" });
    const threadsAt = typeof b.threads_at === "string" ? b.threads_at : d.threads_at;
    if (threadsOnly) {
      await db("rpc/draft_desk_action", "POST", {
        p_id: id, p_revision: b.revision, p_action: action,
        p_threads_content: threadsClean, p_threads_at: threadsAt, p_also_threads: true,
        p_confirm_threads_unknown: b.confirmThreadsUnknown === true,
      });
      return await queueResult(id);
    }
    const image = b.image_url || d.image_url;
    const thumb = b.image_thumb_url || d.image_thumb_url;
    if (!allowedImage(image)) throw new DeskError("先放一張圖");
    const at = Date.parse(b.at);
    const lead = at - Date.now();
    if (!Number.isFinite(at) || lead < QUEUE_MIN_LEAD_MS || lead > QUEUE_MAX_LEAD_MS)
      throw new DeskError("排程時間需在現在 5 分鐘後到 30 天內");
    if (action === "edit" && (!d.queue || d.queue.status !== "pending" || Date.parse(d.queue.scheduled_at) - Date.now() < 120000))
      throw new DeskError(QUEUE_BUSY, 409);
    if (action === "schedule" && d.queue?.status === "failed" && d.queue.error?.includes("發送結果不明") && b.confirmUnknown !== true)
      throw new DeskError("發送結果不明，請先到粉專確認", 409);
    const extraImages = b.extra_images === undefined ? null : validateExtraImages(b.extra_images);
    const alsoWebsite = b.also_website === true;
    let articleId = d.website_article_id;
    let published = Boolean(d.website_payload_hash);
    if (alsoWebsite && (action === "schedule" || b.syncWebsite === true || !published)) {
      const p = websitePayload(cleaned, image, b.force === true);
      const updated = await db("rpc/draft_publish_website", "POST", {
        p_id: id, p_revision: b.revision, p_title: p.title, p_content: p.content, p_hash: p.hash,
      }) as Draft;
      articleId = updated.website_article_id;
      published = true;
    }
    const linkedId = published && articleId && alsoWebsite ? articleId : null;
    const queueContent = queueCopy(cleaned, linkedId);
    try {
      await db("rpc/draft_desk_action", "POST", {
        p_id: id, p_revision: b.revision, p_action: action,
        p_content: queueContent, p_image: image, p_at: new Date(at).toISOString(),
        p_article_id: linkedId || "manual-abl-dialogue-" + id,
        p_confirm_unknown: b.confirmUnknown === true,
        p_draft_content: cleaned, p_thumb: thumb,
        p_opening_index: Number.isInteger(b.opening_index) ? b.opening_index : null,
        p_also_website: alsoWebsite,
        p_threads_content: threadsClean, p_threads_at: wantThreads ? threadsAt : d.threads_at, p_also_threads: alsoThreads,
        p_confirm_threads_unknown: b.confirmThreadsUnknown === true,
        p_extra_images: extraImages,
      });
      return await queueResult(id);
    } catch (e) {
      if (linkedId && e instanceof DeskError) throw new DeskError(e.message, e.status, { ...e.details, websitePublished: true });
      throw e;
    }
  } catch (e) { return deskError(e); }
}
