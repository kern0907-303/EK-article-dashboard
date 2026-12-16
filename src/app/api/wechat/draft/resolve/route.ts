import { NextRequest, NextResponse } from "next/server";
import { findWechatDraftByTitle } from "@/lib/wechat-client";
import { getWechatArticle, updateWechatArticle } from "@/lib/wechat-server";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = typeof body.id === "string" ? body.id : "";
    const confirmed = body.confirmed === "has" || body.confirmed === "missing" ? body.confirmed : "";
    if (!id || !confirmed) return NextResponse.json({ success: false, error: "缺少文章 ID 或草稿箱确认结果" }, { status: 400 });
    const article = await getWechatArticle(id);
    if (!article) return NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    if (article.status !== "unknown") return NextResponse.json({ success: false, error: "只有结果不明的文章可以确认草稿箱状态" }, { status: 409 });

    if (confirmed === "missing") {
      const updated = await updateWechatArticle(id, { status: "failed", draft_media_id: null, last_error: "草稿箱里没找到同标题草稿，确认后可重新送出" });
      return NextResponse.json({ success: true, found: false, article: updated });
    }

    let mediaId: string | null;
    try {
      mediaId = await findWechatDraftByTitle(article.title, article.digest);
    } catch (error) {
      return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "查询草稿箱失败，文章状态未改变" }, { status: 502 });
    }
    if (!mediaId) {
      const updated = await updateWechatArticle(id, { status: "failed", draft_media_id: null, last_error: "草稿箱里没找到同标题草稿，确认后可重新送出" });
      return NextResponse.json({ success: true, found: false, article: updated });
    }
    const updated = await updateWechatArticle(id, { status: "in_draft_box", draft_media_id: mediaId, last_error: null });
    return NextResponse.json({ success: true, found: true, article: updated });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "确认草稿箱失败，文章状态未改变" }, { status: 500 });
  }
}
