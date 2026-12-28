import { NextRequest, NextResponse } from "next/server";
import { callErickCOO } from "@/lib/ai-provider";
import { isGuardBrandKey, scanChatPayload, describeMismatch, GUARD_BRAND_LABEL } from "@/lib/brand-guard";
import { getStoryArgumentSelectionError, type StoryArgumentSelection } from "@/data/skills/story-argument";
import { hasUsableSocialCopy } from "@/lib/expert-routing";
import { ThreadsAdaptationLimitError, ThreadsRequiredPassagesError } from "@/lib/social-drift";
import { reviewArticle } from "@/lib/article-review";
import { appendD8Disclaimer, removeFinalD8Disclaimer } from "@/data/skills/d8-rules";
import { flowStructureOfFramework } from "@/data/skills/frameworks";

export async function POST(req: NextRequest) {
  try {
    const { history, brandName, aiProvider, stage, expertType, subPrompts, brandGuidelines, prevData, platform, copywritingFramework, genre, storyArgument, storyReselection, brandKey, confirmBrandMismatch, movieCard } = await req.json();

    if (stage === "expert" && expertType === "leon" && !hasUsableSocialCopy(prevData?.social_copy)) {
      return NextResponse.json({ error: "請先生成社群文案，再生成網頁架構。" }, { status: 400 });
    }

    const storySelectionError = getStoryArgumentSelectionError(storyArgument as StoryArgumentSelection | undefined);
    if (storySelectionError) {
      return NextResponse.json({ error: storySelectionError, code: "STORY_ARGUMENT_SELECTION_REQUIRED" }, { status: 400 });
    }

    if (stage !== "expert" && stage !== "adapt" && (!history || !Array.isArray(history))) {
      return NextResponse.json(
        { error: "Invalid or missing history payload" },
        { status: 400 }
      );
    }

    if (!brandName) {
      return NextResponse.json(
        { error: "Missing brandName parameter" },
        { status: 400 }
      );
    }

    // 品牌錯置檢查：內容明顯在講另一個品牌時先擋下（前端會跳確認視窗，確認後帶 confirmBrandMismatch 重送）
    if (confirmBrandMismatch !== true && isGuardBrandKey(brandKey)) {
      const mismatch = scanChatPayload({ history, subPrompts, genre, prevData }, brandKey);
      if (mismatch) {
        return NextResponse.json(
          {
            error: `品牌可能搞錯了：${describeMismatch(mismatch)}請確認後再生成。`,
            code: "BRAND_MISMATCH",
            mismatch,
            currentBrand: GUARD_BRAND_LABEL[brandKey],
          },
          { status: 409 }
        );
      }
    }

    // 呼叫模組化 AI 服務（Erick 營運長）
    const result = await callErickCOO(history || [], brandName, aiProvider, stage, expertType, subPrompts, brandGuidelines, prevData, platform, copywritingFramework, genre, storyArgument, storyReselection, movieCard || null);
    let dispatchData = result.dispatchData || null;
    // 只接 FB 長文。Threads、IG 改寫與官網流程維持原樣。
    if (stage === "expert" && expertType === "maya_iris" && platform === "facebook" && typeof dispatchData?.social_copy === "string" && dispatchData.social_copy.trim()) {
      const brand = isGuardBrandKey(brandKey)
        ? (brandKey.toUpperCase() === "ERICK" ? "Erick" : brandKey.toUpperCase())
        : String(brandName || "Erick");
      const review = await reviewArticle({ brand, platform: "facebook", article: dispatchData.social_copy, movieCard: flowStructureOfFramework(copywritingFramework) === "D8" ? movieCard || null : null });
      const reviewedCopy = flowStructureOfFramework(copywritingFramework) === "D8" && movieCard
        ? appendD8Disclaimer(review.final)
        : removeFinalD8Disclaimer(review.final);
      dispatchData = { ...dispatchData, social_copy: reviewedCopy, article_review: review };
    }

    return NextResponse.json({
      content: result.content,
      dispatchData,
    });
  } catch (error: any) {
    console.error("API Error in /api/chat:", error);
    const message = error.message || "Internal Server Error";
    const isThreadsAdaptationRejected = error instanceof ThreadsAdaptationLimitError || error instanceof ThreadsRequiredPassagesError;
    return NextResponse.json(
      { error: message, ...(isThreadsAdaptationRejected ? { code: error.code } : {}) },
      { status: isThreadsAdaptationRejected ? error.status : 500 }
    );
  }
}
