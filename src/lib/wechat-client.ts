import "server-only";

export interface WechatDraftImage {
  buffer: Buffer;
  filename: string;
  sourceUrl?: string;
}

export interface WechatDraftInput {
  title: string;
  author: string;
  digest: string;
  content: string;
  cover: Buffer;
  bodyImages: WechatDraftImage[];
  draftMediaId?: string | null;
}

export interface WechatClientOptions {
  fetchImpl?: typeof fetch;
  appId?: string;
  appSecret?: string;
  now?: () => number;
}

export class WechatApiError extends Error {
  code: number | null;
  unknown: boolean;
  draftMissing: boolean;
  constructor(message: string, code: number | null = null, unknown = false, draftMissing = false) {
    super(message);
    this.name = "WechatApiError";
    this.code = code;
    this.unknown = unknown;
    this.draftMissing = draftMissing;
  }
}

const TOKEN_ENDPOINT = "https://api.weixin.qq.com/cgi-bin/stable_token";
const IMAGE_ENDPOINT = "https://api.weixin.qq.com/cgi-bin/media/uploadimg";
const COVER_ENDPOINT = "https://api.weixin.qq.com/cgi-bin/material/add_material";
const DRAFT_ADD_ENDPOINT = "https://api.weixin.qq.com/cgi-bin/draft/add";
const DRAFT_UPDATE_ENDPOINT = "https://api.weixin.qq.com/cgi-bin/draft/update";
const DRAFT_BATCHGET_ENDPOINT = "https://api.weixin.qq.com/cgi-bin/draft/batchget";

let tokenCache: { token: string; expiresAt: number; appId: string } | null = null;
const draftRequests = new Map<string, Promise<{ mediaId: string; updated: boolean }>>();

function redact(value: string, options: WechatClientOptions): string {
  return value
    .replaceAll(options.appId || "\u0000", "[已遮蔽]")
    .replaceAll(options.appSecret || "\u0000", "[已遮蔽]")
    .replaceAll(tokenCache?.token || "\u0000", "[已遮蔽]")
    .replaceAll(/access_token[=:][^&\s"}]+/gi, "access_token=[已遮蔽]");
}

function optionsWithEnv(options: WechatClientOptions): Required<Pick<WechatClientOptions, "fetchImpl" | "appId" | "appSecret" | "now">> {
  return {
    fetchImpl: options.fetchImpl || fetch,
    appId: options.appId || process.env.WECHAT_MP_APPID || "",
    appSecret: options.appSecret || process.env.WECHAT_MP_APPSECRET || "",
    now: options.now || Date.now,
  };
}

function assertConfig(options: ReturnType<typeof optionsWithEnv>): void {
  if (!options.appId || !options.appSecret) throw new WechatApiError("服务号密钥尚未配置", null, false);
}

async function parseWechatResponse(response: Response, options: ReturnType<typeof optionsWithEnv>, stage: string): Promise<Record<string, unknown>> {
  let json: Record<string, unknown>;
  try {
    json = await response.json() as Record<string, unknown>;
  } catch {
    throw new WechatApiError(`${stage}回传格式无法读取`, null, stage === "新增草稿");
  }
  const code = typeof json.errcode === "number" ? json.errcode : 0;
  if (!response.ok || code !== 0) {
    if (code === 40164) {
      const reportedIp = typeof json.ip === "string" && /^[0-9a-f:.]+$/i.test(json.ip)
        ? json.ip
        : (typeof json.errmsg === "string" ? json.errmsg.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0] || "" : "");
      throw new WechatApiError(`服务器 IP 未加入白名单${reportedIp ? `（微信回报 IP：${reportedIp}）` : ""}`, code);
    }
    if (code === 48001) throw new WechatApiError("账号没有此接口权限，请确认服务号认证已通过", code);
    if (code === 40001 || code === 42001 || code === 40014) tokenCache = null;
    const detail = typeof json.errmsg === "string" ? redact(json.errmsg.slice(0, 160), options) : "未知错误";
    throw new WechatApiError(`${stage}失败${code ? `（${code}）` : `（HTTP ${response.status}）`}：${detail}`, code, false, stage === "更新草稿" && code === 40007);
  }
  return json;
}

async function request(options: ReturnType<typeof optionsWithEnv>, url: string, init: RequestInit, stage: string): Promise<Record<string, unknown>> {
  try {
    return await parseWechatResponse(await options.fetchImpl(url, init), options, stage);
  } catch (error) {
    if (error instanceof WechatApiError) throw error;
    const detail = redact(error instanceof Error ? error.message : "网络错误", options);
    throw new WechatApiError(`${stage}网络错误：${detail}`, null, stage === "新增草稿");
  }
}

async function accessToken(options: ReturnType<typeof optionsWithEnv>): Promise<string> {
  assertConfig(options);
  if (tokenCache && tokenCache.appId === options.appId && tokenCache.expiresAt > options.now() + 5 * 60_000) return tokenCache.token;
  const data = await request(options, TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credential", appid: options.appId, secret: options.appSecret, force_refresh: false }),
  }, "取得服务号凭证");
  const token = typeof data.access_token === "string" ? data.access_token : "";
  if (!token) throw new WechatApiError("取得服务号凭证失败：没有回传凭证", null, false);
  tokenCache = { token, expiresAt: options.now() + (Number(data.expires_in) || 7200) * 1000, appId: options.appId };
  return token;
}

async function uploadImage(options: ReturnType<typeof optionsWithEnv>, token: string, image: WechatDraftImage, endpoint: string, stage: string): Promise<Record<string, unknown>> {
  const form = new FormData();
  form.append("media", new Blob([new Uint8Array(image.buffer)], { type: "image/jpeg" }), image.filename);
  return request(options, `${endpoint}?access_token=${encodeURIComponent(token)}${endpoint === COVER_ENDPOINT ? "&type=image" : ""}`, { method: "POST", body: form }, stage);
}

function articlePayload(input: WechatDraftInput, coverMediaId: string, content: string) {
  return {
    article_type: "news",
    title: input.title,
    author: input.author,
    digest: input.digest,
    content,
    thumb_media_id: coverMediaId,
    need_open_comment: 0,
  };
}

async function sendWechatDraftOnce(input: WechatDraftInput, rawOptions: WechatClientOptions = {}): Promise<{ mediaId: string; updated: boolean }> {
  const options = optionsWithEnv(rawOptions);
  const token = await accessToken(options);
  let content = input.content;
  for (const image of input.bodyImages) {
    const data = await uploadImage(options, token, image, IMAGE_ENDPOINT, "上传内文图片");
    if (typeof data.url !== "string") throw new WechatApiError("上传内文图片失败：没有回传图片网址", null, false);
    if (image.sourceUrl) content = content.split(image.sourceUrl).join(data.url);
  }
  const cover = await uploadImage(options, token, { buffer: input.cover, filename: "cover.jpg" }, COVER_ENDPOINT, "上传封面素材");
  const coverMediaId = typeof cover.media_id === "string" ? cover.media_id : "";
  if (!coverMediaId) throw new WechatApiError("上传封面素材失败：没有回传永久素材 ID", null, false);
  const article = articlePayload(input, coverMediaId, content);
  if (input.draftMediaId) {
    const updated = await request(options, `${DRAFT_UPDATE_ENDPOINT}?access_token=${encodeURIComponent(token)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ media_id: input.draftMediaId, index: 0, ...article }),
    }, "更新草稿");
    if (updated.errcode) throw new WechatApiError("更新草稿失败", Number(updated.errcode));
    return { mediaId: input.draftMediaId, updated: true };
  }
  const added = await request(options, `${DRAFT_ADD_ENDPOINT}?access_token=${encodeURIComponent(token)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ articles: [article] }),
  }, "新增草稿");
  const mediaId = typeof added.media_id === "string" ? added.media_id : "";
  if (!mediaId) throw new WechatApiError("新增草稿失败：没有回传草稿 ID", null, true);
  return { mediaId, updated: false };
}

/** 同一份草稿的並行請求共用一個 promise，避免雙擊造成兩份新增草稿。資料庫 claim 仍是最後一道閘門。 */
export function sendWechatDraft(input: WechatDraftInput, rawOptions: WechatClientOptions = {}): Promise<{ mediaId: string; updated: boolean }> {
  const key = `${input.draftMediaId || "new"}:${input.title}:${input.digest}:${input.content}`;
  const existing = draftRequests.get(key);
  if (existing) return existing;
  const request = sendWechatDraftOnce(input, rawOptions).finally(() => { draftRequests.delete(key); });
  draftRequests.set(key, request);
  return request;
}

/** 只讀查詢草稿箱，依標題與摘要完全相符找回 draft media_id。 */
export async function findWechatDraftByTitle(title: string, digest: string, rawOptions: WechatClientOptions = {}): Promise<string | null> {
  const options = optionsWithEnv(rawOptions);
  const token = await accessToken(options);
  const data = await request(options, `${DRAFT_BATCHGET_ENDPOINT}?access_token=${encodeURIComponent(token)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ offset: 0, count: 20, no_content: 1 }),
  }, "查询草稿箱");
  const items = Array.isArray(data.item) ? data.item : [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const content = row.content && typeof row.content === "object" ? row.content as Record<string, unknown> : null;
    const newsItems = content && Array.isArray(content.news_item) ? content.news_item : [];
    const first = newsItems[0] && typeof newsItems[0] === "object" ? newsItems[0] as Record<string, unknown> : null;
    if (first && first.title === title && first.digest === digest && typeof row.media_id === "string") return row.media_id;
  }
  return null;
}

export function resetWechatTokenCache(): void {
  tokenCache = null;
}
