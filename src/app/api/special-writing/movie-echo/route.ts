import { NextRequest, NextResponse } from "next/server";
import { findMovieCardForBrand } from "@/features/special-writing/movie-echo/movie-cards";
import { auditMovieEcho, createMovieEchoDraft, generateMovieEcho, recheckMovieEchoText, repairMovieEcho } from "@/features/special-writing/movie-echo/service";
import { movieEchoTextToDraft, parseMovieEchoDraft, type MovieEchoDraft, type MovieEchoProblem } from "@/features/special-writing/movie-echo/check";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function brandKey(value: unknown): "nas" | "abl" | "i8" | "" {
  const text = String(value || "").toLowerCase();
  if (text.includes("nas") || text.includes("平衡")) return "nas";
  if (text.includes("abl") || text.includes("艾伯林")) return "abl";
  if (text.includes("i8") || text.includes("初八")) return "i8";
  return "";
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { action?: unknown; brand?: unknown; topic?: unknown; movieId?: unknown; text?: unknown; draft?: unknown; problems?: unknown; priorAudit?: unknown; priorSteps?: unknown; priorCalls?: unknown; priorAttempts?: unknown; recentNames?: unknown; dailyPersonName?: unknown };
    const brand = brandKey(body.brand);
    const topic = String(body.topic || "").trim().slice(0, 500);
    const movie = findMovieCardForBrand(String(body.movieId || ""), brand);
    if (!brand || !topic || !movie) return NextResponse.json({ success: false, error: "請先選品牌、題目與適用的電影" }, { status: 400 });
    const action = String(body.action || "generate");
    if (action === "recheck") {
      const text = String(body.text || "").trim();
      if (!text) return NextResponse.json({ success: false, error: "請先留下文章內容" }, { status: 400 });
      const result = await recheckMovieEchoText({ brand, topic, movie, text });
      const success = result.audit.complete;
      return NextResponse.json({ ...result, success }, { status: success ? 200 : 422 });
    }
    const parseDraftInput = (): MovieEchoDraft => {
      if (body.draft && typeof body.draft === "object") {
        const parsed = parseMovieEchoDraft(JSON.stringify(body.draft));
        if (parsed.draft) return parsed.draft;
      }
      const text = String(body.text || "").trim();
      const draft = movieEchoTextToDraft(text);
      if (draft.title && draft.body) return draft;
      throw new Error("請先取得初稿");
    };
    const priorSteps = Array.isArray(body.priorSteps) ? body.priorSteps as never[] : undefined;
    const priorCalls = Array.isArray(body.priorCalls) ? body.priorCalls as never[] : undefined;
    const priorAttempts = Number(body.priorAttempts) || 0;
    if (action === "draft") {
      const recentNames = Array.isArray(body.recentNames) ? body.recentNames.map(String).slice(-10) : [];
      const dailyPersonName = typeof body.dailyPersonName === "string" ? body.dailyPersonName : undefined;
      const result = await createMovieEchoDraft({ brand, topic, movie, recentNames, dailyPersonName });
      return NextResponse.json({ ...result, success: result.success }, { status: result.success ? 200 : 422 });
    }
    if (action === "audit") {
      const result = await auditMovieEcho({ brand, topic, movie, draft: parseDraftInput(), priorSteps, priorCalls, priorAttempts });
      const success = result.audit.complete;
      return NextResponse.json({ ...result, success }, { status: success ? 200 : 422 });
    }
    if (action === "repair") {
      const problems = Array.isArray(body.problems) ? body.problems as MovieEchoProblem[] : [];
      const priorAudit = body.priorAudit && typeof body.priorAudit === "object" ? body.priorAudit as never : undefined;
      const result = await repairMovieEcho({ brand, topic, movie, draft: parseDraftInput(), problems, priorAudit, priorSteps, priorCalls, priorAttempts });
      const success = result.status !== "檢查沒有完成";
      return NextResponse.json({ ...result, success }, { status: success ? 200 : 422 });
    }
    const result = await generateMovieEcho({ brand, topic, movie });
    const success = result.status !== "檢查沒有完成";
    return NextResponse.json({ success, ...result }, { status: success ? 200 : 422 });
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/sk-[A-Za-z0-9_-]{8,}/g, "[已遮蔽]").slice(0, 240) : "電影呼應文章沒有完成";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
