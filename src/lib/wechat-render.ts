export type WechatBlock =
  | { type: "p"; text: string }
  | { type: "h2"; text: string }
  | { type: "key"; text: string }
  | { type: "image"; url: string; alt: string; prompt: string }
  | { type: "cta"; text: string };

export interface WechatRenderOptions {
  /** 送出時把區塊內的暫存圖片網址換成微信上傳後的網址。 */
  imageUrls?: Record<number, string>;
}

export const WECHAT_STYLES = {
  section: "padding:0 8px;color:#333333;font-size:16px;line-height:1.8;letter-spacing:0.5px",
  p: "margin:0 0 20px",
  h2: "margin:36px 0 18px;padding-left:12px;border-left:4px solid #2F6F73;font-size:18px;font-weight:bold;color:#1F4E52;line-height:1.5",
  key: "margin:24px 0;padding:16px;background-color:#F1F6F6;border-radius:6px;color:#1F4E52;font-weight:bold",
  image: "display:block;width:100%;height:auto;margin:24px 0;border-radius:6px",
  cta: "margin:36px 0 0;padding:18px 16px;background-color:#1F4E52;color:#FFFFFF;border-radius:6px;text-align:center",
} as const;

export function escapeWechatHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** 只把成對的 **文字** 轉成粗體；其餘星號視為一般文字。 */
export function renderWechatInline(text: string): string {
  const parts = text.split("**");
  if (parts.length < 3) return `<span leaf="">${escapeWechatHtml(text)}</span>`;
  return parts
    .map((part, index) => {
      const content = `<span leaf="">${escapeWechatHtml(part)}</span>`;
      return index % 2 === 1 ? `<strong>${content}</strong>` : content;
    })
    .join("");
}

export function renderWechatHtml(blocks: WechatBlock[], options: WechatRenderOptions = {}): string {
  let imageIndex = 0;
  const html = blocks.map((block) => {
    switch (block.type) {
      case "p":
        return `<p style="${WECHAT_STYLES.p}">${renderWechatInline(block.text)}</p>`;
      case "h2":
        return `<p style="${WECHAT_STYLES.h2}">${renderWechatInline(block.text)}</p>`;
      case "key":
        return `<p style="${WECHAT_STYLES.key}">${renderWechatInline(block.text)}</p>`;
      case "cta":
        return `<p style="${WECHAT_STYLES.cta}">${renderWechatInline(block.text)}</p>`;
      case "image": {
        const current = imageIndex;
        imageIndex += 1;
        const url = options.imageUrls?.[current] || block.url;
        return `<img style="${WECHAT_STYLES.image}" src="${escapeWechatHtml(url)}" alt="${escapeWechatHtml(block.alt)}"/>`;
      }
    }
  }).join("");
  return `<section style="${WECHAT_STYLES.section}">${html}</section>`;
}

export function textFromWechatBlocks(blocks: WechatBlock[]): string {
  return blocks.map((block) => block.type === "image" ? block.alt : block.text).join("\n");
}
