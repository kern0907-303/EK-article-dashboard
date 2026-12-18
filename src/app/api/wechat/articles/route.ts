import { NextRequest, NextResponse } from "next/server";
import { archiveWechatArticle, createWechatArticle, getWechatArticle, listWechatArticles, updateWechatArticle } from "@/lib/wechat-server";
import { buildWechatArticlePatch } from "@/lib/wechat-article-patch";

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
    const decision = buildWechatArticlePatch(body, current);
    if (!decision.ok) return NextResponse.json({ success: false, error: decision.error }, { status: decision.status });
    const article = await updateWechatArticle(id, decision.patch);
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
