import sharp from "sharp";
import { deskError, DeskError, getDraft } from "@/lib/draft-desk-server";
import { generateCandidate, storeDeskImage, storeDeskExtraImage } from "@/lib/draft-desk-images";
type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";
export async function POST(req: Request, ctx: Context) {
  try {
    const { id } = await ctx.params;
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const draft = await getDraft(id);
      const queueStatus = draft.queue?.status;
      if (draft.status === "archived" || (draft.status === "scheduled" && !["pending","failed"].includes(queueStatus || "")))
        throw new DeskError("這篇已經開始發送，來不及改", 409);
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File) || file.size > 8_000_000 || !file.type.startsWith("image/"))
        throw new DeskError("請選擇 8 MB 以內的圖片");
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw new DeskError("這張圖的格式讀不了，請換一張或截圖後再傳");
      const input = Buffer.from(await file.arrayBuffer());
      try { await sharp(input, { limitInputPixels: 40_000_000 }).metadata(); }
      catch { throw new DeskError("這張圖的格式讀不了，請換一張或截圖後再傳", 400); }
      return Response.json(form.get("kind") === "extra" ? await storeDeskExtraImage(input) : await storeDeskImage(input));
    }
    const body = await req.json();
    if (body.action !== "generate") throw new DeskError("不支援的操作");
    return Response.json(await generateCandidate(id, String(body.scene || "")));
  } catch (e) { return deskError(e); }
}
