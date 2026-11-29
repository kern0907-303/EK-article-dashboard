// 自動流水線的多平台延伸：以 FB 最終稿為母稿，改寫 IG 與 Threads 版本、渲染輪播圖卡、
// 排入 Threads / Instagram 佇列，並同步產生官網文章（取得 article_id 給 FB 首則留言連結）。
// 設計原則：
// 1. 三個平台與官網都從同一份母稿出發，觀點與事實一致，只改格式與長度。
// 2. 任何一個平台失敗，不影響其他平台，也不影響已排好的 FB。失敗只回報，不自動重發。
// 3. 預設關閉：Render 環境變數 AUTO_MULTIPLATFORM_ENABLED=true 才會執行。
// 只給伺服器端使用。

import { callSeoOptimizer, callWebArticle } from "@/lib/ai-provider";
import { checkSocialDrift, driftFeedback, fitKeepingKeys, keyParagraphs } from "@/lib/social-drift";
import { checkText, inspectForPublish, resolveBrandContext } from "@/lib/brand-guardrail";
import { stripDashes, stripMarkdown } from "@/lib/plain-text";
import { buildFaqJsonLd, faqToPlainText } from "@/lib/seo-optimizer";
import { articleUpdateUrl, existingArticleQuery, pickExistingId } from "@/lib/publish-dedupe";
import { withCoverImage } from "@/lib/article-image.mjs";
import type { TrafficFunnel } from "@/data/brands/conversion";
import { allowedCitationFromTitles } from "@/data/skills/citation-rules";
import { loadApprovedCitationTitles } from "@/lib/citation-library";
import { CAROUSEL_TARGET_MAX, parseSlidesJson, sanitizeSlides, splitArticleToSlides } from "@/lib/carousel-slides.mjs";
import { pointIgLinkToDm } from "@/lib/derivatives-core.mjs";
import { robustJSONParse } from "@/lib/ai-provider";
import { renderCardJpeg } from "@/lib/card-render-server";
import { completeText, uploadPublicJpeg } from "@/lib/social-image-server";
import { hasLiveDuplicate } from "@/lib/social-dedupe";
import { applyMechanicalFixes, brandSubjectHits, brandSubjectSentences, citedBookTitles, gateBlockers, gateMessage, rewriteBrandSubject, runQualityGate, unverifiedCitations } from "@/lib/quality-gate";

export const THREADS_MAX = 500;
export const INSTAGRAM_MAX = 2200;
const THREADS_TARGET = 460;
const INSTAGRAM_TARGET = 1800;

const FULL_BRAND_IDS: Record<string, string> = { nas: "brand_b_nas", abl: "brand_c_abl", i8: "brand_a_i8" };

export function isMultiplatformEnabled(): boolean {
  return process.env.AUTO_MULTIPLATFORM_ENABLED === "true";
}

function offsetMs(envName: string, fallbackMinutes: number): number {
  const parsed = Number.parseInt(process.env[envName] || "", 10);
  const minutes = Number.isFinite(parsed) && parsed >= 0 && parsed <= 24 * 60 ? parsed : fallbackMinutes;
  return minutes * 60 * 1000;
}

/** FB 預定時間往後推：IG 預設 +2 小時（10:10 變 12:10），Threads 預設 +10 小時（變 20:10）。 */
export function platformTimes(fbIso: string): { instagram: string; threads: string } {
  const base = new Date(fbIso).getTime();
  return {
    instagram: new Date(base + offsetMs("AUTO_IG_OFFSET_MIN", 120)).toISOString(),
    threads: new Date(base + offsetMs("AUTO_THREADS_OFFSET_MIN", 600)).toISOString(),
  };
}

/** 在句號、問號、驚嘆號或換行處截斷，不硬砍在句子中間。 */
export function trimAtBoundary(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  const cut = Math.max(slice.lastIndexOf("。"), slice.lastIndexOf("？"), slice.lastIndexOf("！"), slice.lastIndexOf("\n"));
  return (cut >= max * 0.5 ? slice.slice(0, cut + (slice[cut] === "\n" ? 0 : 1)) : slice).trim();
}

const clean = (text: string): string => applyMechanicalFixes(stripDashes(stripMarkdown(String(text || ""))).replace(/【[^】]*】/g, "").trim()).text;

const SYSTEM_DERIVE =
  "你是社群編輯。下面是一篇已定稿的 Facebook 貼文（繁體中文），請把同一份內容改寫成 Threads、Instagram 說明文字和 Instagram 輪播圖卡文字。" +
  "原則：三個版本必須和原文是同一個觀點、同一組事實，只改格式與長度，不可新增原文沒有的觀點、數字、案例或承諾，不可改變原文立場。" +
  "Threads 版：約 400 到 460 字，第一句就是鉤子，口語，一口氣讀完。結尾用原文的收尾句，不要另外改寫成新的問句或結語。" +
  "Instagram 說明版：約 900 到 1500 字，第一行是鉤子（會被截斷預覽，要在前面就吸引人），段落短，保留原文的故事與論點。" +
  "IG 的連結不能點，所以 IG 版不要寫網址，也不要叫讀者去看個人簡介或留言區。原文若寫「連結在留言區第一則」，IG 版一律改成「在下面留言「連結」兩個字，我私訊給你」。邀請讀者留言互動的句子不受影響，照原意保留。" +
  "Threads 版的連結指路維持留言區第一則，不要改。" +
  "輪播圖卡：5 到 7 張，第 1 張是封面鉤子（改寫，不要只複製標題），中間每張只講一個重點，最後一張是溫和收尾或一個問題。每張不超過 40 字，一到兩句，口語。" +
  "不可加入原文沒有的行動呼籲（私訊我們、Link in Bio、首頁連結、預約、報名、了解更多）與主題標籤；不可加入原文沒有的字：卡住、撐、扛、療癒、療效、改善、保證、頻率、能量、調頻、調和。原文用的詞照原文用。" +
  "原文的關鍵句（➤ ❝ ❞ 那一行）、「這幾天留意」那一段、最後一段，在 Threads 與 IG 版都要保留原句或幾乎原句。" +
  "說話的人：只能是艾瑞克的第一人稱，或不指名的客觀陳述，品牌名稱不可以當主詞去認為、相信、陪伴、提供、協助，也不可以用「我們」替品牌發言，原文若有這類句子要改寫掉。" +
  "全部文字：不可出現任何破折號（——、—、─、-），不可出現 Markdown 符號（# * 等），不可出現【】標記或括號註記，不要加主題標籤，停頓用逗號或句號。不可用立刻、保證、一定會這類催促或絕對說法。" +
  '只輸出 JSON：{"threads":"...","instagram":"...","slides":["...","..."]}，不要其他說明。';

export interface DerivedVersions {
  threads: string;
  instagram: string;
  slides: string[];
  source: "ai" | "fallback";
  note: string;
}

function parseDerived(raw: string): { threads: string; instagram: string; slides: string[] } | null {
  // 用共用的寬鬆解析，不要自己切括號。
  // 模型常見的回法是包一層 ```json 或在 JSON 後面多寫一句說明，
  // 原本的 indexOf/lastIndexOf 加 JSON.parse 一碰到就整個失敗，
  // 結果退回機械式截斷，Threads 與 IG 的文字品質掉一截。
  let json: Record<string, unknown>;
  try {
    json = robustJSONParse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof json.threads !== "string" || typeof json.instagram !== "string" || !Array.isArray(json.slides)) return null;
  return { threads: json.threads, instagram: json.instagram, slides: json.slides.map(String) };
}

/** 從母稿改寫 Threads、IG 與輪播文字。AI 失敗時退回機械式截斷與切段，仍然來自同一份母稿。 */
export async function deriveVersions(master: string, avoidWords: string[] = []): Promise<DerivedVersions> {
  let lastError = "";
  // 走樣（加了行動呼籲或禁用字、刪掉關鍵段落）就帶著問題重寫，最多三次
  let driftNote = "";
  let bestDrifted: { issues: number; note: string } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const note = (avoidWords.length ? `\n\n【修改要求，不是原文】上一版出現了不可使用的詞：${avoidWords.slice(0, 8).join("、")}。三個版本都不可出現這些詞，也不可用同義的說法硬帶過，請換個角度表達同一個意思。` : "") + (driftNote ? `\n\n${driftNote}` : "");
      // 2026-10-31：這裡原本給 3000，OpenAI 與 Gemini 都回報被輸出上限切斷，
      // 半截的 JSON 解析必定失敗，於是退回機械式截斷，IG 直接貼了整篇 FB 原文。
      // 規格要求的輸出是 Threads 400 到 460 字、IG 900 到 1500 字、輪播 5 到 7 張各 40 字，
      // 合計約 1500 到 2240 個中文字，中文換算成 token 往往一字超過一個，3000 根本不夠。
      // 原文的關鍵句、「這幾天留意」那一段、收尾句：直接列給模型，要求兩個版本都原句保留（走樣檢查也是看這幾段）
      const keep = keyParagraphs(master);
      const keepNote = keep.length ? `\n\n【必須原句保留，不是原文的一部分】以下段落在 Threads 版與 IG 版都要原句出現（可以調整斷行，不可改字）：\n${keep.map((item, i) => `${i + 1}. ${item.replace(/\n+/g, " ")}`).join("\n")}` : "";
      const raw = await completeText(SYSTEM_DERIVE, master.slice(0, 6000) + keepNote + note, 8000);
      const parsed = parseDerived(raw);
      if (!parsed) {
        // 2026-11-02：又出現一次「格式無法解析」，但失敗當下沒有留下模型究竟回了什麼，
        // 只剩這一句話，無從查起。把回傳的開頭記下來並帶進通知，下次直接看得出來是
        // 包了程式碼區塊、少了欄位，還是回了完全不同的東西。
        const peek = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 80);
        console.warn("[deriveVersions] 解析失敗，模型回傳前 400 字：", String(raw || "").replace(/\s+/g, " ").slice(0, 400));
        lastError = peek ? `AI 回傳格式無法解析，開頭是「${peek}」` : "AI 回傳空內容";
        continue;
      }
      // Threads 超過字數時，從中段拿掉非關鍵段落，不從尾巴硬切（硬切會切掉收尾句與「這幾天留意」那一段）
      const threadsFull = clean(parsed.threads);
      const threads = fitKeepingKeys(threadsFull, THREADS_MAX - 20, keep);
      const instagram = trimAtBoundary(clean(parsed.instagram), INSTAGRAM_MAX - 100);
      const slides = sanitizeSlides(parsed.slides.map(clean), CAROUSEL_TARGET_MAX);
      if (threads.length < 40 || instagram.length < 80 || slides.length < 2) {
        // 哪一項不足也要講清楚，否則同樣查不出是字數問題還是張數問題
        lastError = `AI 回傳內容不足：Threads ${threads.length} 字、IG ${instagram.length} 字、輪播 ${slides.length} 張`;
        console.warn("[deriveVersions]", lastError);
        continue;
      }
      const drift = [...checkSocialDrift(master, threads, "threads").map((issue) => ({ ...issue, message: `Threads ${issue.message}` })), ...checkSocialDrift(master, instagram, "instagram").map((issue) => ({ ...issue, message: `IG ${issue.message}` }))];
      if (drift.length) {
        lastError = `改寫和原文走樣（Threads 原始 ${threadsFull.length} 字）：${drift.map((issue) => issue.message).join("；").slice(0, 200)}`;
        console.warn("[deriveVersions]", lastError);
        if (drift.every((issue) => issue.kind === "dropped") && (!bestDrifted || drift.length < bestDrifted.issues)) {
          bestDrifted = { issues: drift.length, note: lastError };
        }
        driftNote = driftFeedback(drift);
        continue;
      }
      return { threads, instagram, slides, source: "ai", note: "" };
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 120) : "改寫失敗";
    }
  }
  // 三次都走樣（加了東西或刪了關鍵段落）就不排程：回報 fallback，由呼叫端擋下並通知，待處理中心可人工補做。
  // 走樣的版本與機械截斷都不可以照排程自動發出去。
  if (bestDrifted) lastError = `改寫三次仍有關鍵段落沒保留：${bestDrifted.note}`;
  const base = clean(master);
  return {
    threads: trimAtBoundary(base, THREADS_TARGET),
    instagram: trimAtBoundary(base, INSTAGRAM_TARGET),
    slides: splitArticleToSlides(base, CAROUSEL_TARGET_MAX),
    source: "fallback",
    note: `AI 改寫失敗，改用機械式截斷（${lastError}）`,
  };
}

/** 渲染輪播圖卡（IG 貼文 4:5，1080x1350）並上傳到 Supabase 公開儲存桶，回傳公開網址。 */
export async function renderSlideUrls(brandShort: string, slides: string[]): Promise<string[]> {
  const brandId = ({ nas: "brand_b_nas", abl: "brand_c_abl", i8: "brand_a_i8" } as Record<string, string>)[brandShort] || "personal_brand";
  const urls: string[] = [];
  for (let i = 0; i < slides.length; i++) {
    const jpeg = await renderCardJpeg({ brandId, text: slides[i], index: i + 1, total: slides.length, sceneDataUri: null, size: "ig_feed" });
    urls.push(await uploadPublicJpeg(jpeg, brandShort));
  }
  return urls;
}

interface SupabaseEnv { url: string; key: string }
const authHeaders = (env: SupabaseEnv): Record<string, string> => ({
  "Content-Type": "application/json", apikey: env.key, Authorization: `Bearer ${env.key}`, Prefer: "return=representation",
});

/**
 * 同一個任務或同一篇官網文章（同一篇母文章）、同一個平台已經有活著的列了嗎。寫入前最後一道檢查。
 * 2026-11-27 起連 article_id 一起比對：不同任務共用同一篇官網文章時，也算同一篇母文章。
 */
async function alreadyQueued(env: SupabaseEnv, jobId: unknown, platform: string, articleId?: unknown, brand?: unknown): Promise<boolean> {
  const id = String(jobId || "");
  const article = String(articleId || "");
  if (!id && !article) return false;
  try {
    const or = [id ? `job_id.eq.${id}` : "", article ? `article_id.eq.${article}` : ""].filter(Boolean).join(",");
    const res = await fetch(
      `${env.url}/rest/v1/social_publish_queue?or=(${encodeURIComponent(or)})&platform=eq.${encodeURIComponent(platform)}&status=neq.cancelled&select=id,platform,brand,status,job_id,article_id&limit=20`,
      { headers: authHeaders(env), signal: AbortSignal.timeout(15_000) }
    );
    if (!res.ok) return false;
    const rows = await res.json();
    return Array.isArray(rows) && hasLiveDuplicate(rows, { platform, brand: brand ? String(brand) : null, job_id: id || null, article_id: article || null });
  } catch {
    // 查不到就當作沒有，寧可讓資料庫的唯一索引去擋，也不要因為查詢失敗就不發
    return false;
  }
}

/**
 * 寫入 Threads / IG 佇列。新欄位（job_id、article_id、image_urls）尚未建立時，退回不帶新欄位的寫入。
 *
 * 2026-11-25 加上重複防護。10/22 到 11/25 之間有 21 組同一任務同一平台被寫了兩筆，
 * 其中 19 組真的連發了兩篇幾乎一樣的貼文。原因是各條路徑都用「先查有沒有、再寫入」，
 * 中間隔著 30 到 90 秒的 AI 改寫與圖卡生成，兩條路徑可以同時查到「還沒有」。
 * 這裡做的是最後一道檢查，真正的保證在資料庫的唯一索引
 * social_publish_queue_one_live_per_job_platform（唯一索引擋下時回 409，這裡當成已存在）。
 */
async function enqueueSocial(env: SupabaseEnv, row: Record<string, unknown>): Promise<string> {
  const platform = String(row.platform || "");
  if (await alreadyQueued(env, row.job_id, platform, row.article_id, row.brand)) {
    throw new Error(`${platform} 已經有待發的排程，這次不重複寫入`);
  }
  const attempt = async (body: Record<string, unknown>) =>
    fetch(`${env.url}/rest/v1/social_publish_queue`, { method: "POST", headers: authHeaders(env), body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  let res = await attempt(row);
  if (res.status === 409) {
    throw new Error(`${platform} 已經有待發的排程，這次不重複寫入`);
  }
  if (!res.ok && res.status === 400) {
    const text = await res.clone().text();
    if (/job_id|article_id|image_urls|experiment_json|column/i.test(text)) {
      const { job_id: _job, article_id: _article, experiment_json: _experiment, ...rest } = row;
      void _job; void _article; void _experiment;
      res = await attempt(rest);
      if (res.status === 409) throw new Error(`${platform} 已經有待發的排程，這次不重複寫入`);
    }
  }
  if (!res.ok) throw new Error(`寫入排程失敗（${res.status}）：${(await res.text()).slice(0, 160)}`);
  const rows = await res.json();
  const id = Array.isArray(rows) ? rows[0]?.id : rows?.id;
  if (!id) throw new Error("排程已寫入但沒有取得編號");
  return String(id);
}

export interface PlatformOutcome { ok: boolean; id?: string; error?: string; scheduledAt?: string; slides?: number }

export interface MultiplatformInput {
  env: SupabaseEnv;
  jobId: string;
  brandShort: "nas" | "abl" | "i8";
  brandName: string;
  master: string;
  fbScheduledAt: string;
  fbQueueId: string;
  coverUrl: string | null;
  /** 只做指定平台（補單一平台用）。不給就是三個平台全做。 */
  only?: Array<"website" | "instagram" | "threads">;
  /** 只做 IG 或 Threads 時，已存在的官網文章編號，讓社群排程仍能連到官網。 */
  existingArticleId?: string;
  /** 成效回流實驗標籤：寫進 Threads / IG 排程列，之後成效才能對回是哪個結構臂 */
  experiment?: { experiment_id: string; variable: string; arm: string };
  /** 冷或溫。寫進官網文章，頁尾 CTA 依此決定帶去計算機還是小測。判讀不出來就不寫。 */
  funnel?: TrafficFunnel | null;
}

export interface MultiplatformResult {
  derived: { source: string; note: string };
  instagram: PlatformOutcome;
  threads: PlatformOutcome;
  website: PlatformOutcome & { articleId?: string };
}

const safe = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已遮蔽]").replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]").slice(0, 200);

/** 找出品牌名稱當主詞的句子（最多 3 句、每句截 60 字），給重寫要求用。 */
/**
 * 衍生稿（官網、IG、Threads）唯一允許的出處，就是 FB 主稿已經用的那一本。
 *
 * 為什麼這樣判斷：主稿的引用是 generateFacebookDraft 從知識庫挑出來、用書名作者核對過的，
 * 所以主稿裡出現的書必定查證過。衍生稿是從主稿改寫來的，沿用同一本就安全。
 * 主稿沒有引用，衍生稿也不准有，因為沒有東西可以拿來比對。
 *
 * 2026-10-28 發現的洞：引用查證原本只做在 FB 主稿，官網文章是另一支 callWebArticle
 * 獨立改寫的，可以自己憑記憶長出一本書，官網上因此有十幾篇掛著沒查證的引用。
 */
export function allowedCitationFromMaster(master: string, approved?: readonly string[]): { title: string } | null {
  return allowedCitationFromTitles(citedBookTitles(master), approved);
}

export function brandVoiceSentences(article: string, brandId?: string): string[] {
  return brandSubjectSentences(article, brandId);
}

/** 官網文章：母稿改寫成文章，SEO / AEO 優化，上架，回傳 article_id。優化版含紅線詞時保留未優化版。 */
async function publishWebsite(input: MultiplatformInput, forceArticleId?: string): Promise<{ articleId: string; article: string }> {
  const { env, brandShort, brandName, master, coverUrl } = input;
  const fullBrand = FULL_BRAND_IDS[brandShort];
  const provider = process.env.AI_PROVIDER;
  // 衍生稿只能沿用主稿查證過的出處，不可以自己長出一本新書。
  // 2026-11-03：以前只比對母稿，母稿寫出庫外的書時三個平台一起跟著引，
  // 所以現在拿知識庫已確認的書名當標準。清單讀不到時退回舊行為，不誤殺。
  const approvedTitles = await loadApprovedCitationTitles();
  const allowedCitation = allowedCitationFromMaster(master, approvedTitles);
  let written = await callWebArticle(master, brandName, [], undefined, provider);
  if (written.is_local_check) throw new Error("AI 服務未啟用，無法產生官網文章");
  // 品牌名稱不可當主詞發言：發現就帶著問題句子要求重寫，最多再試三次
  for (let attempt = 0; attempt < 3; attempt++) {
    const offending = brandVoiceSentences(written.article, brandShort);
    const badCites = unverifiedCitations(written.article, allowedCitation);
    const redlines = inspectForPublish(clean(written.article), fullBrand, "warm").violatedWords;
    if (!offending.length && !redlines.length && !badCites.length) break;
    written = await callWebArticle(
      `${master}\n\n【修改要求，不是原文】${offending.length ? `上一版出現品牌名稱當主詞的句子：${offending.join("｜")}。請全文重寫，這些句子改成艾瑞克的第一人稱或不指名的客觀陳述，品牌名稱全文最多出現一次且只當地點或服務名稱，標題也不要讓品牌名稱當主詞。` : ""}${redlines.length ? `上一版出現這個品牌不可使用的詞：${redlines.slice(0, 5).join("、")}。請全文重寫，完全不要出現這些詞，改用其他說法（例如次數、頻頻、常常）。` : ""}${badCites.length ? `上一版引用了不可以引用的書：${badCites.map((title) => `《${title}》`).join("、")}。${allowedCitation ? `這一篇只能引用《${allowedCitation.title}》。` : "這一篇不可以引用任何書籍，不要出現書名號。"}請全文重寫並拿掉這些引用與相關的文末出處。` : ""}`,
      brandName, [], undefined, provider,
    );
  }
  // 三次都沒改掉的話，句首品牌名直接換成第一人稱，確保上架的文章不是品牌在說話
  const voiceFix = rewriteBrandSubject(written.article, brandShort);
  let article = clean(voiceFix.text);
  if (article.length < 120) throw new Error("官網文章內容太短");
  let faqText = "";
  let schemaText = "";
  try {
    const optimized = await callSeoOptimizer(article, brandName, [], provider);
    const optimizedText = clean(optimized.optimized_content);
    const faq = (optimized.faq || []).map((item) => ({ q: stripMarkdown(item.q), a: stripMarkdown(item.a) }));
    const context = resolveBrandContext(fullBrand);
    const hits = [
      ...checkText(optimizedText, context).violatedWords,
      ...checkText(faq.map((item) => `${item.q}${item.a}`).join("\n"), context).violatedWords,
    ];
    if (optimizedText.length >= 120 && hits.length === 0 && !brandSubjectHits(optimizedText, brandShort).length && !unverifiedCitations(optimizedText, allowedCitation).length) {
      article = optimizedText;
      // FAQ 與結構化資料只用「這一篇」優化結果組出，避免沿用上一篇的內容
      faqText = faq.length ? faqToPlainText(faq) : "";
      schemaText = faq.length ? buildFaqJsonLd(faq, optimized.title, optimized.meta_description) : "";
    }
  } catch (error) {
    console.warn("[auto-multiplatform] SEO 優化失敗，使用未優化的官網文章：", safe(error));
  }
  if (coverUrl) article = withCoverImage(article, coverUrl);
  const guard = inspectForPublish(article, fullBrand, "warm");
  if (!guard.passed) throw new Error(`官網文章未通過品牌紅線：${guard.violatedWords.slice(0, 5).join("、")}`);
  const webGate = gateBlockers(runQualityGate(article.replace(/!\[[^\]]*\]\([^)]*\)/g, ""), { platform: "website", master, brandId: brandShort }));
  if (webGate.length) throw new Error(`官網文章品管未通過：${gateMessage(webGate)}`);
  const webCites = unverifiedCitations(article, allowedCitation);
  if (webCites.length) throw new Error(`官網文章引用未經查證：${webCites.map((title) => `《${title}》`).join("、")}。引經據典只能沿用主稿查證過的出處`);

  // 常見問答原本完全沒有過閘，直接寫進資料庫，所以「平衡空間如何協助…」這種品牌當主詞的
  // 問句一路發到官網上。問答跟文章適用同一套規則，過不了就不要這一份問答，寧可沒有 FAQ。
  if (faqText) {
    const faqPlain = stripMarkdown(faqText);
    const faqProblems = [
      ...brandSubjectSentences(faqPlain, brandShort).map((line) => `品牌名稱當主詞：${line}`),
      ...gateBlockers(runQualityGate(faqPlain, { platform: "website", brandId: brandShort })).map((issue) => issue.message),
      ...inspectForPublish(faqPlain, fullBrand, "warm").violatedWords.map((word) => `紅線詞「${word}」`),
      ...unverifiedCitations(faqPlain, allowedCitation).map((title) => `未查證引用《${title}》`),
    ];
    if (faqProblems.length) {
      console.warn("[auto-multiplatform] 常見問答沒過閘，這一篇不附 FAQ：", faqProblems.slice(0, 3).join("；"));
      faqText = "";
      schemaText = "";
    }
  }

  const lines = article.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const titleLine = lines.find((line) => !/^!\[/.test(line)) || "未命名文章";
  const title = titleLine.replace(/^#+\s*/, "").replace(/[#*_]/g, "").trim() || "未命名文章";
  const row = { brand_id: brandShort, title, content: article, aeo_schema: schemaText, aeo_faq: faqText ? stripMarkdown(faqText) : "", status: "published", funnel: input.funnel || null };

  let existingId: string | null = forceArticleId || null;
  if (!forceArticleId) {
    try {
      const existing = await fetch(existingArticleQuery(env.url, brandShort, title), { headers: { apikey: env.key, Authorization: `Bearer ${env.key}` }, signal: AbortSignal.timeout(20_000) });
      existingId = existing.ok ? pickExistingId(await existing.json()) : null;
    } catch { existingId = null; }
  }
  const res = await fetch(existingId ? articleUpdateUrl(env.url, existingId) : `${env.url}/rest/v1/insights_articles`, {
    method: existingId ? "PATCH" : "POST", headers: authHeaders(env), body: JSON.stringify(row), signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`官網寫入失敗（${res.status}）：${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const id = Array.isArray(data) ? data[0]?.id : data?.id;
  if (id === undefined || id === null) throw new Error("官網已寫入但沒有取得文章編號");
  return { articleId: String(id), article };
}

/** 用新規則重寫既有官網文章（同一個 article_id，網址與 FB 留言連結不變）。失敗時舊文章保持原樣。 */
export async function rewriteWebsiteArticle(input: Pick<MultiplatformInput, "env" | "brandShort" | "brandName" | "master" | "coverUrl" | "funnel"> & { articleId: string }): Promise<{ articleId: string; article: string }> {
  return publishWebsite({ ...input, jobId: "", fbScheduledAt: "", fbQueueId: "" }, input.articleId);
}

/**
 * 用目前的 FB 主稿重寫一則「已經存在」的 Threads 或 IG 排程，時間與排程列不變，只換內容。
 * 給「重新優化」用：主稿換了之後，衍生稿才不會跟主稿講不同的事。
 * 任何一關沒過就整則不採用，舊的原樣保留，絕不會把排程換成壞的。
 */
export async function rewriteSocialPost(input: {
  env: SupabaseEnv;
  brandShort: "nas" | "abl" | "i8";
  master: string;
  platform: "instagram" | "threads";
  /** social_publish_queue 的列 id，必須還是 pending */
  rowId: string;
}): Promise<{ text: string; slides: number; note: string }> {
  const { env, brandShort, master, platform, rowId } = input;
  const fullBrand = FULL_BRAND_IDS[brandShort];
  const max = platform === "instagram" ? INSTAGRAM_MAX : THREADS_MAX;

  let derived = await deriveVersions(master);
  const pick = () => (platform === "instagram" ? derived.instagram : derived.threads);
  // 品牌紅線擋到就帶著被擋的詞換個說法再改寫一次
  const blocked = inspectForPublish(pick(), fullBrand, "warm").violatedWords;
  if (blocked.length) {
    const retried = await deriveVersions(master, blocked);
    if (retried.source === "ai") derived = retried;
  }
  // 改寫沒成功（含三次都和原文走樣）時，derived 是母稿的機械截斷，不可以寫進排程列
  if (derived.source === "fallback") throw new Error(`改寫沒有成功，不更新排程：${derived.note || "原因未記錄"}`);
  const content = pick();
  if (!content.trim()) throw new Error("改寫沒有回傳內容");
  if (content.length > max) throw new Error(`超過 ${platform === "instagram" ? "Instagram" : "Threads"} 上限 ${max} 字`);
  const guard = inspectForPublish(content, fullBrand, "warm");
  if (!guard.passed) throw new Error(`未通過品牌紅線：${guard.violatedWords.slice(0, 5).join("、")}`);
  const gate = gateBlockers(runQualityGate(content, { platform, master }));
  if (gate.length) throw new Error(`品管未通過：${gateMessage(gate)}`);
  const socialCites = unverifiedCitations(content, allowedCitationFromMaster(master, await loadApprovedCitationTitles()));
  if (socialCites.length) throw new Error(`引用未經查證：${socialCites.map((title) => `《${title}》`).join("、")}。只能沿用主稿查證過的出處`);

  // IG 的輪播圖卡文字跟著主稿換，重新渲染；渲染失敗就沿用舊圖，只換文字
  let imageUrls: string[] = [];
  let note = "";
  if (platform === "instagram") {
    try {
      const slideBlocks = derived.slides.flatMap((slide) => gateBlockers(runQualityGate(slide, { platform: "slide" })));
      if (slideBlocks.length) throw new Error(`圖卡文字品管未通過：${gateMessage(slideBlocks)}`);
      imageUrls = await renderSlideUrls(brandShort, derived.slides);
      if (imageUrls.length < 2) throw new Error("輪播張數不足");
    } catch (error) {
      imageUrls = [];
      note = `輪播圖卡沿用舊的：${safe(error)}`;
    }
  }

  const patch: Record<string, unknown> = { content, updated_at: new Date().toISOString() };
  if (imageUrls.length >= 2) { patch.image_url = imageUrls[0]; patch.image_urls = imageUrls; }
  const res = await fetch(`${env.url}/rest/v1/social_publish_queue?id=eq.${encodeURIComponent(rowId)}&status=eq.pending`, {
    method: "PATCH", headers: authHeaders(env), body: JSON.stringify(patch), signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`更新排程失敗（${res.status}）：${(await res.text()).slice(0, 160)}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error("這則排程已不是待發狀態");
  if (derived.note) note = note ? `${note}；${derived.note}` : derived.note;
  return { text: content, slides: imageUrls.length, note };
}

/** 記錄官網文章編號；FB 待發時供首則留言使用，已發佈時只補齊關聯。 */
export async function linkArticleToFacebookQueue(env: SupabaseEnv, queueId: string, articleId: string): Promise<void> {
  const res = await fetch(`${env.url}/rest/v1/publish_queue?id=eq.${encodeURIComponent(queueId)}&status=in.(pending,sent)`, {
    method: "PATCH", headers: authHeaders(env), body: JSON.stringify({ article_id: articleId, updated_at: new Date().toISOString() }), signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`官網連結寫回 FB 排程失敗（${res.status}）`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("FB 排程已取消或失敗，沒有寫入官網關聯");
}

/**
 * 主流程。每個平台獨立 try，互不影響。回傳每個平台的結果，由呼叫端決定要通知什麼。
 * 順序：官網（取得連結）→ 改寫 → 圖卡 → IG → Threads。
 */
export async function runMultiplatform(input: MultiplatformInput): Promise<MultiplatformResult> {
  const { env, jobId, brandShort, master, fbScheduledAt } = input;
  const fullBrand = FULL_BRAND_IDS[brandShort];
  const times = platformTimes(fbScheduledAt);
  const result: MultiplatformResult = {
    derived: { source: "none", note: "" },
    instagram: { ok: false }, threads: { ok: false }, website: { ok: false },
  };

  const want = (platform: "website" | "instagram" | "threads") => !input.only || input.only.includes(platform);
  let articleId: string | undefined = input.existingArticleId;
  if (want("website")) {
    articleId = undefined;
    try {
      const site = await publishWebsite(input);
      articleId = site.articleId;
      await linkArticleToFacebookQueue(env, input.fbQueueId, articleId);
      result.website = { ok: true, articleId, id: articleId };
    } catch (error) {
      result.website = { ok: false, error: safe(error), ...(articleId ? { articleId } : {}) };
    }
  }
  if (!want("instagram") && !want("threads")) return result;

  const socialAllowedCitation = allowedCitationFromMaster(master, await loadApprovedCitationTitles());
  const citeBlock = (text: string): string => {
    const bad = unverifiedCitations(text, socialAllowedCitation);
    if (!bad.length) return "";
    return `引用未經查證：${bad.map((title) => `《${title}》`).join("、")}`;
  };

  let derived: DerivedVersions | null = null;
  try {
    derived = await deriveVersions(master);
    // 品牌紅線擋到時，帶著被擋的詞請 AI 換個說法再改寫一次，不直接放棄這個平台
    const fullBrandId = FULL_BRAND_IDS[brandShort];
    const blockedWords = [...new Set([
      ...(want("instagram") ? inspectForPublish(derived.instagram, fullBrandId, "warm").violatedWords : []),
      ...(want("threads") ? inspectForPublish(derived.threads, fullBrandId, "warm").violatedWords : []),
    ])];
    if (blockedWords.length) {
      const retried = await deriveVersions(master, blockedWords);
      if (retried.source === "ai") derived = retried;
    }
    result.derived = { source: derived.source, note: derived.note };
    // 改寫沒有成功時，derived 裡裝的是母稿的機械截斷：
    // IG 會變成整篇 FB 原文一字不改，Threads 會變成前 460 字硬切。
    // 那種內容通過得了品管與品牌紅線，因為它本來就是已經過關的母稿，
    // 所以必須在這裡擋下來。寧可讓這兩個平台留空、在待處理中心等人工補做，
    // 也不要讓沒有改寫過的內容照排程自動發出去。
    if (derived.source !== "ai") {
      const reason = `改寫沒有成功，不排程以免把母稿原文直接貼到社群。${derived.note || "原因未記錄"}`;
      if (want("instagram")) result.instagram = { ok: false, error: reason };
      if (want("threads")) result.threads = { ok: false, error: reason };
      return result;
    }
  } catch (error) {
    const message = safe(error);
    result.instagram = { ok: false, error: `改寫失敗：${message}` };
    result.threads = { ok: false, error: `改寫失敗：${message}` };
    return result;
  }

  let imageUrls: string[] = [];
  let imageError = "";
  try {
    const slideBlocks = derived.slides.flatMap((slide) => gateBlockers(runQualityGate(slide, { platform: "slide" })));
    if (slideBlocks.length) throw new Error(`圖卡文字品管未通過：${gateMessage(slideBlocks)}`);
    imageUrls = await renderSlideUrls(brandShort, derived.slides);
  } catch (error) {
    imageError = safe(error);
  }

  // Instagram：一定要有圖，圖卡失敗就不發（不發沒有圖的 IG）
  if (want("instagram")) try {
    if (imageUrls.length < 2) throw new Error(`輪播圖卡失敗：${imageError || "張數不足"}`);
    // IG 的留言與說明欄連結都不能點，個人簡介也帶不了每篇不同的追蹤參數。
    // 指路一律改成「留關鍵字，我私訊給你」，由 n8n 的 instagram_comment_dm 送出可點的連結。
    const content = pointIgLinkToDm(derived.instagram);
    if (content.length > INSTAGRAM_MAX) throw new Error("IG 說明超過 2200 字");
    const guard = inspectForPublish(content, fullBrand, "warm");
    if (!guard.passed) throw new Error(`未通過品牌紅線：${guard.violatedWords.slice(0, 5).join("、")}`);
    const gate = gateBlockers(runQualityGate(content, { platform: "instagram", master }));
    if (gate.length) throw new Error(`品管未通過：${gateMessage(gate)}`);
    const cites = citeBlock(content);
    if (cites) throw new Error(cites);
    const id = await enqueueSocial(env, {
      platform: "instagram", brand: brandShort, content, image_url: imageUrls[0], image_urls: imageUrls,
      scheduled_at: times.instagram, status: "pending", job_id: jobId, ...(articleId ? { article_id: articleId } : {}),
      ...(input.experiment ? { experiment_json: input.experiment } : {}),
    });
    result.instagram = { ok: true, id, scheduledAt: times.instagram, slides: imageUrls.length };
  } catch (error) {
    result.instagram = { ok: false, error: safe(error) };
  }

  // Threads：有輪播就帶輪播，圖卡失敗時退回純文字（Threads 允許純文字）
  if (want("threads")) try {
    const content = derived.threads;
    if (content.length > THREADS_MAX) throw new Error("Threads 超過 500 字");
    const guard = inspectForPublish(content, fullBrand, "warm");
    if (!guard.passed) throw new Error(`未通過品牌紅線：${guard.violatedWords.slice(0, 5).join("、")}`);
    const gate = gateBlockers(runQualityGate(content, { platform: "threads", master }));
    if (gate.length) throw new Error(`品管未通過：${gateMessage(gate)}`);
    const cites = citeBlock(content);
    if (cites) throw new Error(cites);
    const withImages = imageUrls.length >= 2;
    const id = await enqueueSocial(env, {
      platform: "threads", brand: brandShort, content,
      image_url: withImages ? imageUrls[0] : null, ...(withImages ? { image_urls: imageUrls } : {}),
      scheduled_at: times.threads, status: "pending", job_id: jobId, ...(articleId ? { article_id: articleId } : {}),
      ...(input.experiment ? { experiment_json: input.experiment } : {}),
    });
    result.threads = { ok: true, id, scheduledAt: times.threads, slides: withImages ? imageUrls.length : 0 };
    if (!withImages) result.threads.error = `Threads 改為純文字：${imageError || "圖卡不足"}`;
  } catch (error) {
    result.threads = { ok: false, error: safe(error) };
  }
  return result;
}

/** 給 current_step 與 Telegram 用的簡短摘要 */
export function summarize(result: MultiplatformResult): { step: string; problems: string[] } {
  const problems: string[] = [];
  const label = (name: string, outcome: PlatformOutcome) => {
    if (!outcome.ok) { problems.push(`${name}：${outcome.error || "失敗"}`); return `${name}失敗`; }
    if (outcome.error) problems.push(`${name}：${outcome.error}`);
    return `${name}已排程`;
  };
  if (result.derived.note) problems.push(result.derived.note);
  const parts = [label("官網", result.website), label("IG", result.instagram), label("Threads", result.threads)];
  return { step: `已排程，未審（FB、${parts.join("、")}）`, problems };
}
