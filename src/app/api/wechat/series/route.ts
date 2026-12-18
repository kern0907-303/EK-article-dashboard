import { NextRequest, NextResponse } from "next/server";
import { createWechatSeriesArticles } from "@/lib/wechat-server";
import { validateWechatSeriesRows } from "@/lib/wechat-series";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rows = validateWechatSeriesRows(body.rows);
    const result = await createWechatSeriesArticles(rows);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "建立系列文章失败";
    const status = /请先执行 2026-12-18_wechat_articles_brief\.sql/u.test(message) ? 503 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
