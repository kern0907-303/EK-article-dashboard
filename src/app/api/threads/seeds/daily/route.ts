import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { THREADS_STRUCTURE_IDS, type ThreadsBrand, type ThreadsStructureId } from "@/data/skills/threads-method";
import { generateSeedFixtureDraft, runDailyThreadsSeedProcess } from "@/lib/threads-fb-seed-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const secret = process.env.AUTO_PIPELINE_CRON_SECRET || "";
  const received = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  return !!secret && received.length === secret.length && timingSafeEqual(Buffer.from(received), Buffer.from(secret));
}

/** 每日由 Threads 排程器呼叫；fixture 模式只回傳草稿與檢查結果，不寫佇列或資料表。 */
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "未授權" }, { status: 401 });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* cron may send an empty body */ }
  try {
    if (body.mode === "fixture") {
      const brand = String(body.brand || "") as ThreadsBrand;
      const structureType = String(body.structureType || "") as ThreadsStructureId;
      const text = String(body.text || "").trim();
      const sourcePostId = String(body.sourcePostId || "fixture-thread").slice(0, 160);
      if (!(brand === "abl" || brand === "nas" || brand === "i8") || !(THREADS_STRUCTURE_IDS as readonly string[]).includes(structureType) || !text) {
        return NextResponse.json({ error: "fixture 需要有效品牌、Threads 結構型與短文" }, { status: 400 });
      }
      const result = await generateSeedFixtureDraft({
        brand, structureType, sourcePostId, text,
        readerReplies: typeof body.readerReplies === "number" ? body.readerReplies : null,
      });
      return NextResponse.json({ success: true, testOnly: true, ...result });
    }
    const result = await runDailyThreadsSeedProcess();
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Threads 種子流程失敗";
    console.error("[threads-fb-seed] daily run failed:", message.replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]"));
    return NextResponse.json({ error: message.slice(0, 260) }, { status: 502 });
  }
}
