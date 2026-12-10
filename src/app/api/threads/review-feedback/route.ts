import { NextResponse } from "next/server";
import { getThreadsReviewFeedbackReport } from "@/lib/threads-direct-server";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") || "200");
    const items = await getThreadsReviewFeedbackReport(limit);
    return NextResponse.json({ items, count: items.length, read_only: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "退回重寫意見查詢失敗";
    return NextResponse.json({ error: message.slice(0, 240) }, { status: 500 });
  }
}
