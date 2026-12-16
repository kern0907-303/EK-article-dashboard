import { NextRequest, NextResponse } from "next/server";
import { getWechatArticle, processWechatImage, updateWechatArticle } from "@/lib/wechat-server";
import { generateImageBuffer, uploadPublicJpeg } from "@/lib/social-image-server";

export const maxDuration = 300;

const imagePromptRules = "No text, no logo, no close-up face, no religious symbols, no medical symbols.";

async function storeBuffer(input: Buffer, kind: "cover" | "body") {
  const output = await processWechatImage(input, kind);
  return uploadPublicJpeg(output, "wechat");
}

export async function POST(req: NextRequest) {
  try {
    let id = "";
    let kind: "cover" | "body" = "body";
    let blockIndex = -1;
    let prompt = "";
    let file: File | null = null;
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await req.formData();
      id = String(form.get("id") || "");
      kind = form.get("kind") === "cover" ? "cover" : "body";
      blockIndex = Number(form.get("blockIndex"));
      prompt = String(form.get("prompt") || "");
      const candidate = form.get("file");
      if (candidate instanceof File) file = candidate;
    } else {
      const body = await req.json().catch(() => ({}));
      id = typeof body.id === "string" ? body.id : "";
      kind = body.kind === "cover" ? "cover" : "body";
      blockIndex = Number(body.blockIndex);
      prompt = typeof body.prompt === "string" ? body.prompt : "";
    }
    if (!id) return NextResponse.json({ success: false, error: "缺少文章 ID" }, { status: 400 });
    const article = await getWechatArticle(id);
    if (!article) return NextResponse.json({ success: false, error: "找不到这篇文章" }, { status: 404 });
    if (article.status === "sending") return NextResponse.json({ success: false, error: "文章正在送出，请稍候" }, { status: 409 });
    if (article.status === "unknown") return NextResponse.json({ success: false, error: "结果不明，请先确认草稿箱，不会自动重送" }, { status: 409 });
    if (kind === "body" && (!Number.isInteger(blockIndex) || blockIndex < 0 || article.body[blockIndex]?.type !== "image")) return NextResponse.json({ success: false, error: "找不到要更新的内文图" }, { status: 400 });
    if (file) {
      if (!/^image\/(jpeg|png)$/.test(file.type) || file.size > 10 * 1024 * 1024) return NextResponse.json({ success: false, error: "只接受 10MB 以内的 JPG 或 PNG" }, { status: 400 });
    }
    const bodyBlock = article.body[blockIndex];
    const savedPrompt = kind === "cover"
      ? article.cover_prompt || "A calm editorial scene"
      : bodyBlock?.type === "image" ? bodyBlock.prompt : "A calm editorial scene";
    const source = file
      ? Buffer.from(await file.arrayBuffer())
      : (await generateImageBuffer(`${prompt || savedPrompt}. ${imagePromptRules}`, kind === "cover" ? "1536x1024" : "1024x1024")).buffer;
    const url = await storeBuffer(source, kind);
    const nextStatus = "draft";
    if (kind === "cover") {
      const updated = await updateWechatArticle(id, { cover_url: url, status: nextStatus, guard_result: null });
      return NextResponse.json({ success: true, article: updated, url });
    }
    const nextBody = article.body.map((block, index) => index === blockIndex && block.type === "image" ? { ...block, url } : block);
    const updated = await updateWechatArticle(id, { body: nextBody, status: nextStatus, guard_result: null });
    return NextResponse.json({ success: true, article: updated, url });
  } catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : "图片处理失败" }, { status: 500 }); }
}
