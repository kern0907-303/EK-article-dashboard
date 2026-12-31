import { deskError, DeskError, getDraft } from "@/lib/draft-desk-server";
import { generateCandidate, storeDeskImage } from "@/lib/draft-desk-images";
type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";
export async function POST(req: Request, ctx: Context) {
  try {
    const { id } = await ctx.params;
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      await getDraft(id);
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File) || file.size > 8_000_000 || !file.type.startsWith("image/"))
        throw new DeskError("請選擇 8 MB 以內的圖片");
      return Response.json(await storeDeskImage(Buffer.from(await file.arrayBuffer())));
    }
    const body = await req.json();
    if (body.action !== "generate") throw new DeskError("不支援的操作");
    return Response.json(await generateCandidate(id, String(body.scene || "")));
  } catch (e) { return deskError(e); }
}
