import sharp from "sharp";
import { allowedImage, db, DeskError, getDraft } from "@/lib/draft-desk-server";
import { uploadPublicJpeg, generateImageBuffer } from "@/lib/social-image-server";

export async function storeDeskImage(input: Buffer) {
  if (input.length > 8_000_000) throw new DeskError("圖片不可超過 8 MB");
  const source = sharp(input, { limitInputPixels: 40_000_000 }).rotate();
  let full: Buffer = Buffer.alloc(0);
  for (let quality = 90; quality >= 70; quality -= 5) {
    full = await source.clone().resize(1080,1350,{ fit: "cover" }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (full.length <= 300_000) break;
  }
  const thumb = await sharp(full).resize({ width: 200 }).jpeg({ quality: 75, mozjpeg: true }).toBuffer();
  const image_url = await uploadPublicJpeg(full, "abl");
  const image_thumb_url = await uploadPublicJpeg(thumb, "abl");
  return { image_url, image_thumb_url };
}
// Preserve text at the edges of explanatory cards.
export async function prepareDeskExtraImage(input: Buffer) {
  if (input.length > 8_000_000) throw new DeskError("圖片不可超過 8 MB");
  const source = sharp(input, { limitInputPixels: 40_000_000 }).rotate();
  let full: Buffer = Buffer.alloc(0);
  for (let quality = 90; quality >= 85; quality--) {
    full = await source.clone().resize(1080, 1350, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true }).toBuffer();
    if (full.length <= 500_000) break;
  }
  const thumb = await sharp(full).resize({ width: 200, withoutEnlargement: true })
    .jpeg({ quality: 80, mozjpeg: true }).toBuffer();
  return { full, thumb };
}
export async function storeDeskExtraImage(input: Buffer) {
  const { full, thumb } = await prepareDeskExtraImage(input);
  const url = await uploadPublicJpeg(full, "abl");
  const thumbUrl = await uploadPublicJpeg(thumb, "abl");
  if (!allowedImage(url) || !allowedImage(thumbUrl)) throw new DeskError("圖片網址不正確");
  return { url, thumb: thumbUrl };
}
export async function backfillThumb(id: string) {
  const d = await getDraft(id);
  if (d.image_thumb_url || !allowedImage(d.image_url)) return d;
  const res = await fetch(d.image_url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!res.ok || Number(res.headers.get("content-length") || 0) > 8_000_000) return d;
  const reader = res.body?.getReader();
  if (!reader) return d;
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8_000_000) { await reader.cancel(); return d; }
    chunks.push(Buffer.from(value));
  }
  const thumb = await sharp(Buffer.concat(chunks), { limitInputPixels: 40_000_000 }).rotate()
    .resize({ width: 200, withoutEnlargement: true }).jpeg({ quality: 75, mozjpeg: true }).toBuffer();
  const url = await uploadPublicJpeg(thumb, "abl");
  await db("post_drafts?id=eq." + id + "&image_url=eq." + encodeURIComponent(d.image_url) +
    "&image_thumb_url=is.null", "PATCH", { image_thumb_url: url });
  return getDraft(id);
}
export async function generateCandidate(id: string, scene: string) {
  const d = await getDraft(id);
  if (!scene.trim() || scene.length > 1500) throw new DeskError("請填寫畫面描述");
  if (d.image_count >= 5) throw new DeskError("這篇已畫 5 張，要再畫請告訴 Claude", 409);
  const reserved = await db("post_drafts?id=eq." + id + "&image_count=eq." + d.image_count + "&select=id", "PATCH",
    { image_count: d.image_count + 1, image_scene: scene }, "return=representation");
  if (!reserved?.length) throw new DeskError("圖片次數剛剛有更新，請重新整理", 409);
  const prompt = "Realistic bright editorial photograph, one dominant color, simple background, no text or watermark. " +
    "A fictional everyday Taiwanese or East Asian person with a visible facial expression performing an action. " +
    "Show a contradiction between words and hands or opposite reactions of two people, faithful to this scene: " +
    scene + ". Anatomically correct complete hands and fingers. No illustration or watercolor.";
  let image: Awaited<ReturnType<typeof storeDeskImage>>;
  try {
    const { buffer } = await generateImageBuffer(prompt);
    image = await storeDeskImage(buffer);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const reason = /timeout|timed out|abort/i.test(message) ? "逾時" :
      /quota|credit|billing|429|insufficient/i.test(message) ? "額度不足或服務限流" :
      /policy|safety|content|拒/i.test(message) ? "內容被拒" : "圖片服務或儲存失敗";
    throw new DeskError(reason, 502, { imageCount: d.image_count + 1, remaining: 4 - d.image_count });
  }
  const rows = await db("post_drafts?id=eq." + id + "&image_count=eq." + (d.image_count + 1) + "&select=revision",
    "PATCH", { candidate_image_url: image.image_url, candidate_thumb_url: image.image_thumb_url }, "return=representation");
  if (!rows?.length) throw new DeskError("另一張圖片已開始產生，請重新整理", 409);
  return getDraft(id);
}
