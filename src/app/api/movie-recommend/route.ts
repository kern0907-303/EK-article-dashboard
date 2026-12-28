import { NextRequest, NextResponse } from "next/server";
import { pipelineDb } from "@/lib/auto-pipeline-server";
import { recommendMovies } from "@/lib/movie-recommender";

export const dynamic = "force-dynamic";

function brandKey(value: unknown): string {
  const text = String(value || "").toLowerCase();
  if (text.includes("nas") || text.includes("平衡")) return "nas";
  if (text.includes("abl") || text.includes("艾伯林")) return "abl";
  if (text.includes("i8") || text.includes("初八")) return "i8";
  if (text.includes("erick") || text.includes("艾瑞克")) return "erick";
  return "";
}

async function recentAutomaticMovies(brand: string): Promise<string[]> {
  try {
    const rows = await pipelineDb<Array<{ experiment_json?: unknown }>>(
      "auto_pipeline_jobs",
      `brand_id=ilike.*${encodeURIComponent(brand)}*&select=experiment_json,created_at&order=created_at.desc&limit=30`,
    );
    return rows.map((row) => {
      const value = row.experiment_json && typeof row.experiment_json === "object" ? row.experiment_json as Record<string, unknown> : {};
      const structure = value.flow_structure_meta && typeof value.flow_structure_meta === "object" ? value.flow_structure_meta as Record<string, unknown> : {};
      if (String(structure.id || "").toUpperCase() !== "D8") return "";
      return String(value.movie_card_id || value.movieCardId || "").trim().toUpperCase();
    }).filter(Boolean).slice(0, 4);
  } catch {
    return [];
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { brand?: unknown; topic?: unknown; recentIds?: unknown };
    const brand = brandKey(body.brand);
    const topic = String(body.topic || "").trim().slice(0, 500);
    if (!brand || !topic) return NextResponse.json({ success: false, error: "請提供品牌與題目" }, { status: 400 });
    const manualRecent = Array.isArray(body.recentIds) ? body.recentIds.map((id) => String(id)).filter(Boolean).slice(0, 4) : [];
    const automaticRecent = await recentAutomaticMovies(brand);
    const recentIds = [...new Set([...automaticRecent, ...manualRecent])].slice(0, 4);
    const result = await recommendMovies({ brand, topic, recentIds, skipRecent: false });
    return NextResponse.json({ success: true, ...result, automaticRecentIds: automaticRecent });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message.slice(0, 180) : "電影推薦失敗" }, { status: 500 });
  }
}
