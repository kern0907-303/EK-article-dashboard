import { NextRequest, NextResponse } from "next/server";
import { checkWechatGuard } from "@/lib/wechat-guard";
import { renderWechatHtml } from "@/lib/wechat-render";
import { publicImagePrefix } from "@/lib/social-image-server";
import { getWechatArticle, updateWechatArticle } from "@/lib/wechat-server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return NextResponse.json({ success: false, error: "缺少文章 ID" }, { status: 400 });
    const article = await getWechatArticle(id);
    if (!article) return NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    const prefix = publicImagePrefix();
    if (!prefix) return NextResponse.json({ success: false, error: "后台未设置 Supabase 图片储存桶" }, { status: 503 });
    const html = renderWechatHtml(article.body);
    const guard = checkWechatGuard({ title: article.title, digest: article.digest, body: article.body, coverUrl: article.cover_url }, html, { publicImagePrefix: prefix });
    const updated = await updateWechatArticle(id, { guard_result: guard, last_error: guard.passed ? null : "文章未通过红线或格式检查" });
    return NextResponse.json({ success: guard.passed, guard, article: updated }, { status: guard.passed ? 200 : 422 });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "检查文章失败" }, { status: 500 });
  }
}
