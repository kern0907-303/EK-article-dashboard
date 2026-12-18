import { NextRequest, NextResponse } from "next/server";
import { applyWechatGuardOverride, checkWechatGuard } from "@/lib/wechat-guard";
import { renderWechatHtml } from "@/lib/wechat-render";
import { publicImagePrefix } from "@/lib/social-image-server";
import { WechatApiError, sendWechatDraft } from "@/lib/wechat-client";
import { claimWechatArticle, downloadOwnedImage, getWechatArticle, markStaleSendingAsUnknown, releaseWechatArticleLock, updateWechatArticle } from "@/lib/wechat-server";

export const maxDuration = 300;

function evaluateGuard(article: { title: string; digest: string; body: import("@/lib/wechat-render").WechatBlock[]; cover_url: string | null }, html: string, prefix: string, allowRedLines: boolean, overrideAt: string) {
  const guard = checkWechatGuard({ title: article.title, digest: article.digest, body: article.body, coverUrl: article.cover_url }, html, { publicImagePrefix: prefix });
  return applyWechatGuardOverride(guard, allowRedLines, overrideAt);
}

export async function POST(req: NextRequest) {
  let id = "";
  try {
    const body = await req.json().catch(() => ({}));
    id = typeof body.id === "string" ? body.id : "";
    const allowRedLines = body.allowRedLines === true;
    const overrideAt = new Date().toISOString();
    if (!id) return NextResponse.json({ success: false, error: "缺少文章 ID" }, { status: 400 });
    let article = await getWechatArticle(id);
    if (!article) return NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    article = await markStaleSendingAsUnknown(article);
    if (article.status === "unknown") return NextResponse.json({ success: false, unknown: true, error: "结果不明，请先到草稿箱确认", article }, { status: 409 });
    const prefix = publicImagePrefix();
    if (!prefix) return NextResponse.json({ success: false, error: "后台未设置 Supabase 图片储存桶" }, { status: 503 });
    const html = renderWechatHtml(article.body);
    const guard = evaluateGuard(article, html, prefix, allowRedLines, overrideAt);
    if (!guard.passed) {
      await updateWechatArticle(id, { guard_result: guard, last_error: "文章未通过红线或格式检查" });
      return NextResponse.json({ success: false, error: "文章未通过检查，请先修正标红项目", guard }, { status: 422 });
    }
    const claimed = await claimWechatArticle(id);
    if (!claimed) return NextResponse.json({ success: false, error: "正在送出，请不要重复按" }, { status: 409 });
    try {
      const claimedHtml = renderWechatHtml(claimed.body);
      const claimedGuard = evaluateGuard(claimed, claimedHtml, prefix, allowRedLines, overrideAt);
      if (!claimedGuard.passed) {
        await updateWechatArticle(id, { status: "draft", guard_result: claimedGuard, last_error: "文章未通过红线或格式检查" });
        return NextResponse.json({ success: false, error: "文章未通过检查，请先修正标红项目", guard: claimedGuard }, { status: 422 });
      }
      const cover = await downloadOwnedImage(claimed.cover_url || "");
      const bodyImages = [];
      for (const [index, block] of claimed.body.entries()) {
        if (block.type === "image") bodyImages.push({ buffer: await downloadOwnedImage(block.url), filename: `body-${index}.jpg`, sourceUrl: block.url });
      }
      const result = await sendWechatDraft({
        title: claimed.title, author: (process.env.WECHAT_MP_AUTHOR || "和频共振").slice(0, 16), digest: claimed.digest,
        content: claimedHtml, cover, bodyImages, draftMediaId: claimed.draft_media_id,
      });
      let updated;
      try {
        updated = await updateWechatArticle(id, { status: "in_draft_box", draft_media_id: result.mediaId, draft_sent_at: new Date().toISOString(), push_started_at: null, last_error: null, guard_result: claimedGuard });
      } catch {
        return NextResponse.json({ success: false, unknown: true, mediaId: result.mediaId, error: `微信草稿已送出，但资料库写回失败。请保留 media_id：${result.mediaId}，不要自动重送。` }, { status: 504 });
      }
      return NextResponse.json({ success: true, article: updated, mediaId: result.mediaId, updated: result.updated });
    } catch (error) {
      const unknown = error instanceof WechatApiError && error.unknown;
      const message = unknown ? "结果不明，请先到草稿箱确认" : (error instanceof Error ? error.message : "送出草稿失败");
      await updateWechatArticle(id, { status: unknown ? "unknown" : "failed", last_error: message, push_started_at: null });
      if (error instanceof WechatApiError && (error.draftMissing || /草稿.*不存在|不存在/.test(error.message))) return NextResponse.json({ success: false, error: "原草稿已不在草稿箱，可能已发表，请按「另存为新草稿」", draftMissing: true }, { status: 409 });
      return NextResponse.json({ success: false, unknown, error: message }, { status: unknown ? 504 : 502 });
    } finally { releaseWechatArticleLock(id); }
  } catch (error) {
    if (id) releaseWechatArticleLock(id);
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "送出草稿失败" }, { status: 500 });
  }
}
