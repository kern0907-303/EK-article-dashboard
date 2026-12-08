import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { generateThreadsForTomorrow } from "@/lib/threads-direct-server";
import { runDailyThreadsSeedProcess } from "@/lib/threads-fb-seed-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const secret = process.env.AUTO_PIPELINE_CRON_SECRET || "";
  const received = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  return !!secret && received.length === secret.length && timingSafeEqual(Buffer.from(received), Buffer.from(secret));
}

/** n8n 每晚 21:30 呼叫；強制手動測試也須帶相同的排程密鑰。 */
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "未授權" }, { status: 401 });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* 排程器可送空 body */ }
  try {
    const threads = await generateThreadsForTomorrow(new Date(), body.force === true);
    const seeds = await runDailyThreadsSeedProcess();
    return NextResponse.json({ success: true, ...threads, seedProcess: seeds });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Threads 產稿失敗";
    console.error("[threads-direct] daily generation failed:", message.replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]"));
    return NextResponse.json({ error: message.slice(0, 260) }, { status: 502 });
  }
}
