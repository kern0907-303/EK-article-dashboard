import { NextRequest, NextResponse } from "next/server";
import { applyThreadsReview } from "@/lib/threads-direct-server";
import { normalizeThreadsReviewAction } from "@/lib/threads-review-actions";

export const dynamic = "force-dynamic";

/** n8n Form Trigger 的提交端點；token 會以 hash 核對並單次使用。 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: "請求內容不是 JSON" }, { status: 400 }); }
  try {
    const result = await applyThreadsReview({
      queueId: String(body.queue_id || ""),
      token: String(body.token || ""),
      action: normalizeThreadsReviewAction(body.action),
      editedContent: body.final_content == null ? undefined : String(body.final_content),
      feedback: body.feedback == null ? undefined : String(body.feedback),
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "審稿送出失敗";
    return NextResponse.json({ error: message.slice(0, 240) }, { status: 400 });
  }
}
