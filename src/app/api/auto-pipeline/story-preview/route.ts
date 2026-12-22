import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE, isGateEnabled, isValidToken } from "@/lib/auth";
import { generateFacebookDraft, type StyleHistory } from "@/lib/auto-generate";
import { getAIConfig } from "@/lib/ai-provider";
import { STORY_TECHNIQUES, type StorySelection } from "@/data/skills/story-craft";
import { countComparisonPhrases } from "@/data/skills/threads-method";

type PreviewEntry = {
  job_id?: string;
  brand_id?: string;
  scheduled_at?: string | null;
  audience?: string;
  source_scene?: string;
  claim?: string;
  brand_rules?: string;
  prompt?: string;
  technique?: string;
};

type PreviewBody = { entries?: PreviewEntry[] } | { note?: string; entries?: PreviewEntry[] };

const EMPTY_HISTORY: StyleHistory = { titles: [], openings: [], amplifiers: [], structures: [], cites: [] };

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gu, "[已遮蔽]")
    .replace(/AIzaSy[A-Za-z0-9_-]{8,}/gu, "[已遮蔽]")
    .replace(/Bearer\s+\S+/giu, "Bearer [已遮蔽]")
    .replace(/[\r\n\t]+/gu, " ")
    .slice(0, 240);
}

async function retryOnce<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    return run();
  }
}

async function requireAdmin(req: NextRequest): Promise<NextResponse | null> {
  if (!isGateEnabled()) return NextResponse.json({ error: "管理者登入尚未設定" }, { status: 503 });
  if (!(await isValidToken(req.cookies.get(AUTH_COOKIE)?.value))) return NextResponse.json({ error: "未授權" }, { status: 401 });
  return null;
}

function bodyChars(text: string): number {
  return String(text || "").split(/\r?\n/u).slice(1).join("\n").length;
}

/** 管理者專用純預演：只跑正式模型流程，不建立 job、排程、通知或任何資料表寫入。 */
export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  if (process.env.STORY_PREVIEW_OFFLINE === "1") {
    return NextResponse.json({ error: "STORY_PREVIEW_OFFLINE 只允許測試環境，預演 API 不接受保底稿" }, { status: 500 });
  }

  let body: PreviewBody;
  try {
    body = await req.json() as PreviewBody;
  } catch {
    return NextResponse.json({ error: "請提供合法 JSON" }, { status: 400 });
  }
  const entries = Array.isArray(body.entries) ? body.entries : [];
  if (!entries.length || entries.length > 3) {
    return NextResponse.json({ error: "預演一次需提供 1 到 3 篇素材" }, { status: 400 });
  }

  const configuredProvider = getAIConfig().provider;
  const results = [];
  for (const [index, entry] of entries.entries()) {
    const brand = String(entry.brand_id || "").toLowerCase();
    const scene = String(entry.source_scene || entry.prompt || "").trim();
    if (!/^(nas|abl|i8|erick)$/u.test(brand) || !scene) {
      results.push({ job_id: entry.job_id || null, brand_id: brand || null, provider: configuredProvider, error: "素材缺少有效 brand_id 或 source_scene" });
      continue;
    }
    const story: StorySelection & { material: string; audience: string; claim: string; brand_rules: string } = {
      selected: true,
      reason: "管理者純預演，不寫入週批次",
      technique: String(entry.technique || STORY_TECHNIQUES[index % STORY_TECHNIQUES.length]),
      original_scheduled_at: entry.scheduled_at || null,
      confirm_status: "pending",
      feedback: "",
      source_prompt: scene,
      material: scene,
      audience: String(entry.audience || "依素材判斷"),
      claim: String(entry.claim || ""),
      brand_rules: String(entry.brand_rules || "沿用既有品牌紅線"),
    };
    const prompt = [
      "【故事稿管理者純預演】",
      "【不引用】",
      `素材情境：${scene}`,
      entry.claim ? `核心主張：${entry.claim}` : "",
      entry.brand_rules ? `品牌規則：${entry.brand_rules}` : "",
    ].filter(Boolean).join("\n");
    try {
      const generated = await generateFacebookDraft({
        brandId: brand,
        prompt,
        seed: `story-preview:${entry.job_id || index}`,
        history: EMPTY_HISTORY,
        retry: retryOnce,
        storyMode: story,
        modelProvider: configuredProvider,
      });
      const hardHits = generated.sentenceRepair?.finalHardIssues || [];
      results.push({
        job_id: entry.job_id || null,
        brand_id: brand,
        provider: generated.draftProvider || configuredProvider,
        draft_provider: generated.draftProvider || configuredProvider,
        rewrite_providers: generated.rewriteProviders,
        repair_providers: generated.repairProviders,
        title: generated.draft.split(/\r?\n/u).find((line) => line.trim())?.trim() || "",
        text: generated.draft,
        blueprint: generated.storyBlueprint || null,
        chars: generated.draft.length,
        body_chars: bodyChars(generated.draft),
        comparison_count: countComparisonPhrases(generated.draft),
        hard_hits: hardHits,
        final_severity: generated.finalSeverity,
        rewrite_count: generated.rewriteCount,
        guard_hits: generated.guardrailHits,
      });
    } catch (error) {
      results.push({ job_id: entry.job_id || null, brand_id: brand, provider: configuredProvider, error: safeError(error) });
    }
  }
  return NextResponse.json({ success: results.every((result) => !("error" in result)), provider: configuredProvider, results });
}
