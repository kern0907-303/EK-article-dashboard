import { NextRequest, NextResponse } from "next/server";
import { fallbackMovieRecommendations } from "@/features/special-writing/movie-echo/movie-recommender";

export const dynamic = "force-dynamic";

function brandKey(value: unknown): "nas" | "abl" | "i8" | "" {
  const text = String(value || "").toLowerCase();
  if (text.includes("nas") || text.includes("平衡")) return "nas";
  if (text.includes("abl") || text.includes("艾伯林")) return "abl";
  if (text.includes("i8") || text.includes("初八")) return "i8";
  return "";
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { brand?: unknown; topic?: unknown; recentIds?: unknown };
    const brand = brandKey(body.brand);
    const topic = String(body.topic || "").trim().slice(0, 500);
    if (!brand || !topic) return NextResponse.json({ success: false, error: "請提供品牌與題目" }, { status: 400 });
    const recentIds = Array.isArray(body.recentIds) ? body.recentIds.map((id) => String(id)).filter(Boolean).slice(0, 20) : [];
    return NextResponse.json({ success: true, recommendations: fallbackMovieRecommendations({ brand, topic, recentIds }), provider: "keyword", fallback: true });
  } catch {
    return NextResponse.json({ success: false, error: "電影推薦失敗，請改用手動選擇" }, { status: 500 });
  }
}
