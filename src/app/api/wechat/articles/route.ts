import { NextRequest, NextResponse } from "next/server";
import { archiveWechatArticle, createWechatArticle, getWechatArticle, listWechatArticles, updateWechatArticle } from "@/lib/wechat-server";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "文章资料操作失败" }, { status: 503 });
}

export async function GET(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (id) {
      const article = await getWechatArticle(id);
      return article ? NextResponse.json({ success: true, article }) : NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    }
    return NextResponse.json({ success: true, articles: await listWechatArticles() });
  } catch (error) { return errorResponse(error); }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 200) : "";
    if (!topic) return NextResponse.json({ success: false, error: "请先输入题目" }, { status: 400 });
    return NextResponse.json({ success: true, article: await createWechatArticle(topic) });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return NextResponse.json({ success: false, error: "缺少文章 ID" }, { status: 400 });
    const current = await getWechatArticle(id);
    if (!current) return NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    if (current.status === "sending") return NextResponse.json({ success: false, error: "文章正在送出，暂时不能修改" }, { status: 409 });
    if (body.body !== undefined && !Array.isArray(body.body)) return NextResponse.json({ success: false, error: "正文区块格式无效" }, { status: 400 });
    const patch: Record<string, unknown> = {};
    for (const key of ["topic", "title", "digest", "body", "cover_url", "cover_prompt", "planned_at"] as const) if (key in body) patch[key] = body[key];
    if (body.status === "draft" || body.status === "failed" || body.status === "in_draft_box" || body.status === "unknown") patch.status = body.status;
    if (body.status === "unknown" && current.status !== "unknown") return NextResponse.json({ success: false, error: "只有结果不明的文章可以确认草稿箱状态" }, { status: 409 });
    if (body.status === "in_draft_box" && typeof body.draft_media_id === "string") patch.draft_media_id = body.draft_media_id;
    if (body.status === "in_draft_box" && typeof body.draft_media_id !== "string" && !current.draft_media_id) return NextResponse.json({ success: false, error: "没有 media_id，不能标成已进草稿箱" }, { status: 409 });
    if (body.status === "draft" && body.draft_media_id === null) patch.draft_media_id = null;
    if (typeof body.last_error === "string" || body.last_error === null) patch.last_error = body.last_error;
    const article = await updateWechatArticle(id, patch);
    return article ? NextResponse.json({ success: true, article }) : NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id") || (await req.json().catch(() => ({}))).id;
    if (typeof id !== "string" || !id) return NextResponse.json({ success: false, error: "缺少文章 ID" }, { status: 400 });
    return NextResponse.json({ success: true, archived: await archiveWechatArticle(id) });
  } catch (error) { return errorResponse(error); }
}
