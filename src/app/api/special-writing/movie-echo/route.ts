import { NextRequest, NextResponse } from "next/server";
import { findMovieCardForBrand } from "@/features/special-writing/movie-echo/movie-cards";
import { generateMovieEcho, recheckMovieEchoText } from "@/features/special-writing/movie-echo/service";

export const dynamic = "force-dynamic";
export const maxDuration = 240;

function brandKey(value: unknown): "nas" | "abl" | "i8" | "" {
  const text = String(value || "").toLowerCase();
  if (text.includes("nas") || text.includes("平衡")) return "nas";
  if (text.includes("abl") || text.includes("艾伯林")) return "abl";
  if (text.includes("i8") || text.includes("初八")) return "i8";
  return "";
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { action?: unknown; brand?: unknown; topic?: unknown; movieId?: unknown; text?: unknown };
    const brand = brandKey(body.brand);
    const topic = String(body.topic || "").trim().slice(0, 500);
    const movie = findMovieCardForBrand(String(body.movieId || ""), brand);
    if (!brand || !topic || !movie) return NextResponse.json({ success: false, error: "請先選品牌、題目與適用的電影" }, { status: 400 });
    if (body.action === "recheck") {
      const text = String(body.text || "").trim();
      if (!text) return NextResponse.json({ success: false, error: "請先留下文章內容" }, { status: 400 });
      return NextResponse.json({ success: true, ...recheckMovieEchoText({ brand, topic, movie, text }) });
    }
    const result = await generateMovieEcho({ brand, topic, movie });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/sk-[A-Za-z0-9_-]{8,}/g, "[已遮蔽]").slice(0, 240) : "電影呼應文章沒有完成";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
