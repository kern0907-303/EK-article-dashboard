import { checkWechatGuard, type WechatGuardHit } from "@/lib/wechat-guard";
import { renderWechatHtml, textFromWechatBlocks, type WechatBlock } from "@/lib/wechat-render";

export function buildWechatCopyHtml(blocks: WechatBlock[]): string {
  return renderWechatHtml(blocks);
}

export function buildWechatCopyText(blocks: WechatBlock[]): string {
  return textFromWechatBlocks(blocks);
}

/**
 * 複製前只顯示文字紅線；封面／圖片網址等「送微信」專用檢查不在手動貼上的提醒裡。
 * 這裡使用固定的本機前綴，避免尚未生成圖片時把複製按鈕擋住。
 */
export function checkWechatCopyGuard(title: string, digest: string, body: WechatBlock[], html = buildWechatCopyHtml(body)): WechatGuardHit[] {
  const result = checkWechatGuard(
    { title, digest, body, coverUrl: "https://copy.local/cover.jpg" },
    html,
    { publicImagePrefix: "https://copy.local/" },
  );
  return result.blockers.filter((hit) => hit.field === "title" || hit.field === "digest" || hit.field === "body" || hit.field === "image_alt");
}

export function getWechatImageDownloads(coverUrl: string | null, body: WechatBlock[]): Array<{ url: string; filename: string }> {
  const downloads: Array<{ url: string; filename: string }> = [];
  if (coverUrl) downloads.push({ url: coverUrl, filename: "cover.jpg" });
  let bodyIndex = 0;
  for (const block of body) {
    if (block.type !== "image" || !block.url) continue;
    bodyIndex += 1;
    downloads.push({ url: block.url, filename: `${String(bodyIndex).padStart(2, "0")}.jpg` });
  }
  return downloads;
}
