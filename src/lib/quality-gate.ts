import { checkErickRules, erickHardIssues } from "@/data/skills/erick-corrections";
// 品管關卡：發佈前對每一份文字做「機械可判斷」的檢查，免費、即時、一定會擋。
// 範圍：亂碼與壞稿、AI 殘留、格式規範、平台長度、與母稿的一致性。
// 品牌紅線與文體規則仍由 brand-guardrail、genre-check 負責，這裡不重複。
// 判斷型問題（編造案例、語氣、跨平台是否說同一件事）交給 Paperclip 的編輯 AI。
// 純函式、不依賴伺服器環境，方便單獨測試。

import { THREADS_PLATFORM_MAX_CHARS } from "@/lib/social-drift";
import { D8_FICTION_DISCLAIMER } from "@/data/skills/d8-rules";

export type GateLevel = "block" | "warn";
export interface GateIssue { level: GateLevel; code: string; message: string }
export type GatePlatform = "facebook" | "instagram" | "threads" | "website" | "slide";

export const PLATFORM_LIMITS: Record<GatePlatform, number> = { facebook: 63206, instagram: 2200, threads: THREADS_PLATFORM_MAX_CHARS, website: 80000, slide: 60 };

// 只在簡體字出現、繁體不會用的常見字。三個以上才擋，一到兩個只提醒（引用或人名偶爾會有）。
const SIMPLIFIED_ONLY = "这们个来说过还时为学会点对无现发国动实开长门问业经样种么优创错机见当买卖读话该观觉艺总结让认识写与东两关兴书带产亲务习乐处备头题办导爱权级变场师应战报温条极构标检气术汉烟热电画显毕盘离难页预领颜饭馆驾鱼鸟龙";
const SIMPLIFIED_SET = new Set(SIMPLIFIED_ONLY.split(""));

const MOJIBAKE_SET = "\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122";
const MOJIBAKE = new RegExp(`[ÃÂäåæçèéïâ][${MOJIBAKE_SET}]{2}|Ã[${MOJIBAKE_SET}¡-ÿ]`);
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const AI_PREFIX = /^\s*(以下是|以下為|好的[，,。]\s*(以下|我|這)|當然[，,。]\s*(以下|我|這)|(很)?抱歉[，,]\s*我(無法|不能)(提供|協助|生成|撰寫|完成)|我無法(提供|協助|生成|撰寫|完成)|作為.{0,8}(AI|助理|模型)|Here is|Here's|Sure[,!]|Certainly[,!])/i;
const AI_ANYWHERE = /(as an ai language model|作為一個?(AI|人工智慧)|我是(AI|人工智慧)|以上是(改寫|重寫|整理)|希望(這|以上)(篇|份|個)?(內容|版本)(對你|能幫))/i;
// 預留字樣。原本只認【】、{{}}、[待補] 這幾種包法。
// 2026-11-25 實例：I8 那篇「你的店被模仿了，然後呢」在正文留下整張空表，
// 「客人 A，（填入當時狀況），（填入你的判斷），（回購、介紹、留下來）」連著三列，
// 用的是全形括號，整個漏過去，一路上架到官網才被編輯 AI 擋下來。
const PLACEHOLDER = /【[^】]{0,30}(?:需補|待補|待確認|請補|補上|填入|範例|示例|XX)[^】]{0,30}】|[（(][^）)]{0,24}(?:填入|請填|待填|自行填|自行補|待補|需補|待確認|請補)[^）)]{0,24}[）)]|\{\{[^}]*\}\}|\bTODO\b|\blorem ipsum\b|\bundefined\b|\bnull\b|\[待補\]|XXX/i;
const DASHES = /[—–─―]|--/;
const MARKDOWN = /^\s{0,3}#{1,6}\s|\*\*[^*]+\*\*|^\s*[-*]\s+\S|`{3}/m;
const TRAILING_BAD = /[，、：；,:;（(「『“]\s*$/;

// 免責聲明類句子：品牌規則「文章裡不放故事情境為示意這類聲明」。含這些字樣的整句會被移除。
const DISCLAIMER = /(故事)?情境(僅)?為示意|以上(故事|內容|情境)?(皆|均)?為虛構|純屬虛構|僅為示意|虛構情境|情境為虛構/;
function hasInvalidDisclaimer(text: string): boolean {
  const body = String(text || "");
  const lines = body.split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 1;
  return lines.some((line, index) => DISCLAIMER.test(line) && !(index === last && line.trim() === D8_FICTION_DISCLAIMER));
}
// 跨篇預告：他明確說過不要出這種系列文。讀者多半只會看到其中一篇，
// 被預告的那一篇他不會記得，也不一定讀得到，等於把結尾浪費在一個不會兌現的承諾上。
// 提示詞已經禁止，這裡是機械保險，漏網的整句移除。
const NEXT_POST_TEASER = /(下一篇|下篇|下一回|下次(再|我)?(聊|說|談|講))/;
// 對外品牌名稱一律用全名，不寫縮寫。前面是英數字或 # 的不處理（例如主題標籤）。
const BRAND_ABBREV = /(?<![A-Za-z0-9#])(ABL|NAS|I8)(?![A-Za-z0-9])/g;
const BRAND_FULL: Record<string, string> = { ABL: "艾伯林量子調頻", NAS: "平衡空間", I8: "初八企業顧問" };
export const BRAND_NAMES: readonly string[] = ["平衡空間", "艾伯林量子調頻", "初八企業顧問"];

/**
 * 書籍引用的查證。
 *
 * 艾瑞克的寫作規則：引經據典只能用他自己的知識庫，先確認書與作者、讀過全文再引用，不憑記憶。
 * 2026-10-27 發現自動流水線完全沒有實作這條，15 篇已排程的 ABL 文章引了 15 本書，
 * 其中 12 本根本不在知識庫裡，等於模型憑記憶寫的。
 *
 * 這裡只負責「抓出文章引了哪些書」與「比對是不是允許的那一本」，
 * 挑書與查證由 chooseKnowledgeSource 負責。
 */
const BOOK_TITLE = /《([^》]{1,60})》/g;
// 書名一律只用中文寫法，不要在後面補英文原名。
// 2026-11-25 查到 5 篇這樣寫，4 篇已經上線：
// 《創業這條路》（The E-Myth Revisited）、《快思慢想》（Thinking, Fast and Slow）、
// 《競爭策略》（Competitive Strategy）。這是機械式修正，整段括號直接拿掉就好。
const BOOK_FOREIGN_NAME = /(《[^》]{1,60}》)\s*[（(]\s*[A-Za-z][^）)]{2,60}[）)]/g;
// 同一條規則的另一種寫法，直接寫成一個子句：
// 「本文引用觀點出自麥克·葛伯所著《創業這條路》，原書英文書名為 The E-Myth Revisited。」
// 括號版用上面那條處理，子句版用這一條，兩種都要拿掉。
const BOOK_FOREIGN_CLAUSE = /[，,]?\s*(?:原書)?(?:英文)?書名[為是]?\s*[A-Za-z][^。！？\n]*[。]?/g;

// 表格被壓平成逗號串接的指紋。
// 提示詞禁止 Markdown，模型就把表格自己改寫成一行逗號串接，
// 留下「？，」「。，」這種句末標點後面緊接分隔號的壞標點，在官網上讀起來是一堆碎片。
// 2026-11-26 實例：「往前推三個月，當時做了哪些關鍵決定？，找到決定的起點」。
const FLATTENED_TABLE = /[？。！][，、]/;

// 生成時殘留的結構標記，單獨成行。
// 2026-11-26 實例：文章接近結尾有一行只寫「結尾」。
const STRUCTURE_MARKER = /^[ \t　]*(?:結尾|開頭|前言|正文|內文|本文|小標題|標題|段落|過渡句)[ \t　]*$/m;

/** 文章裡出現的所有書名，去重 */
export function citedBookTitles(text: string): string[] {
  const body = String(text || "");
  const found = new Set<string>();
  BOOK_TITLE.lastIndex = 0;
  let hit: RegExpExecArray | null;
  while ((hit = BOOK_TITLE.exec(body)) !== null) {
    const title = hit[1].trim();
    if (title) found.add(title);
  }
  BOOK_TITLE.lastIndex = 0;
  return [...found];
}

/**
 * 未經查證的引用。allowed 傳 null 代表這篇沒有拿到任何經過查證的出處，
 * 此時文章裡任何一本書都是違規。
 */
export function unverifiedCitations(text: string, allowed: { title: string } | null, allowedMovieTitles: readonly string[] = []): string[] {
  const titles = citedBookTitles(text);
  const allowedTitles = new Set([allowed?.title || "", ...allowedMovieTitles].filter(Boolean));
  if (!allowedTitles.size) return titles;
  return titles.filter((title) => !allowedTitles.has(title));
}

/**
 * 最後一道保險：把引用到核可清單以外的書的整句移除。
 *
 * 2026-11-03：生成時發現引用違規會要求模型重寫，但最多三次，三次改不掉就照樣出稿，
 * 結果待發內容裡累積了三十幾篇引用庫外的書。他選擇自動拿掉引用、文章照發。
 *
 * approved 是知識庫已確認的書名。空陣列代表清單讀取失敗，這時什麼都不動，
 * 不要在資料庫不通的時候把每一篇的引用都拔光。
 */
export function stripUnapprovedCitations(
  text: string,
  approved: readonly string[],
  allowedMovieTitles: readonly string[] = [],
): { text: string; removed: string[] } {
  const body = String(text || "");
  if (!approved.length || !body) return { text: body, removed: [] };
  const allowed = new Set([...approved, ...allowedMovieTitles].map((title) => title.trim()).filter(Boolean));
  const removed = new Set<string>();
  const kept: string[] = [];
  for (const line of body.split("\n")) {
    if (!BOOK_TITLE.test(line)) { BOOK_TITLE.lastIndex = 0; kept.push(line); continue; }
    BOOK_TITLE.lastIndex = 0;
    const sentences = line.split(/(?<=[。！？])/);
    const stay = sentences.filter((sentence) => {
      const bad = citedBookTitles(sentence).filter((title) => !allowed.has(title));
      bad.forEach((title) => removed.add(title));
      return bad.length === 0;
    });
    const rest = stay.join("").trim();
    if (rest) kept.push(rest);
  }
  if (!removed.size) return { text: body, removed: [] };
  const out = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text: out, removed: [...removed] };
}

/** 沒有指名出處的研究宣稱。不擋稿，只提醒，因為有時是在轉述常識。 */
const VAGUE_RESEARCH = /(研究(顯示|指出|發現|證實)|根據研究|科學家(發現|指出)|專家(表示|指出)|有(一項)?研究)/;

export function vagueResearchClaim(text: string): string {
  const hit = String(text || "").match(VAGUE_RESEARCH);
  return hit ? hit[0] : "";
}

/**
 * 品牌名稱當主詞發言的偵測。
 *
 * 舊版列出「認為、相信、陪你…」這些動詞當黑名單，中文動詞列不完，實際漏掉非常多
 * （「平衡空間想在這裡停一下」「平衡空間邀請你」「初八企業顧問談現金流」都沒擋到）。
 * 所以反過來寫：預設全部算違規，只放行兩種合法用法。
 *
 *   地點      前面緊接 在/到/來/去/找/是/進    「我在平衡空間帶過一個案子」
 *   服務名稱  後面緊接 的                      「平衡空間的生命數字」
 *
 * 另外放行主題標籤（#平衡空間）與行尾、引號收尾，這些不是在發言。
 * 合法用法本身也有上限：全文最多出現一次（主題標籤不計）。
 */
const BRAND_OK_BEFORE = /[在到來去找是進]\s*$/;
// 後面緊接空白也放行：品牌縮寫展開之後會留下空格（「ABL 信息場調和」→「艾伯林量子調頻 信息場調和」），
// 那是排版殘留不是發言。2026-11-26 這條規則提升成擋稿之後，不放行會變成實際的誤擋。
const BRAND_OK_AFTER = /^(的|」|』|）|\)|\n|\s|$)/;

export interface BrandSubjectHit {
  /** 違規片段，用來顯示與回饋給 AI */
  snippet: string;
  /** subject 品牌當主詞發言；repeat 合法但出現太多次 */
  reason: "subject" | "repeat";
}

/** 指定品牌就只檢查該品牌，沒指定就檢查三個品牌 */
const namesFor = (brandId?: string): string[] => {
  const key = String(brandId || "").toUpperCase();
  return BRAND_FULL[key] ? [BRAND_FULL[key]] : [...BRAND_NAMES];
};

/** 找出文字裡品牌當主詞發言的地方。回傳空陣列代表這段文字的說話者沒問題。 */
export function brandSubjectHits(text: string, brandId?: string): BrandSubjectHit[] {
  const body = String(text || "");
  const hits: BrandSubjectHit[] = [];
  for (const name of namesFor(brandId)) {
    let countable = 0;
    for (let at = body.indexOf(name); at >= 0; at = body.indexOf(name, at + name.length)) {
      const before = body.slice(Math.max(0, at - 1), at);
      const after = body.slice(at + name.length, at + name.length + 1);
      if (before === "#" || before === "＃") continue; // 主題標籤不是在發言
      countable += 1;
      if (BRAND_OK_BEFORE.test(before)) continue; // 當地點
      if (BRAND_OK_AFTER.test(after)) continue; // 當服務名稱或句尾
      hits.push({ reason: "subject", snippet: body.slice(at, at + name.length + 8).replace(/\s+/g, " ") });
    }
    if (countable > 1) hits.push({ reason: "repeat", snippet: `${name}（全文出現 ${countable} 次，規則是最多一次）` });
  }
  return hits;
}

/** 把違規的整句挑出來，帶給 AI 當重寫依據 */
export function brandSubjectSentences(text: string, brandId?: string): string[] {
  const body = String(text || "");
  const bad = body
    .split(/(?<=[。！？\n])/)
    .map((line) => line.trim())
    .filter((line) => line && brandSubjectHits(line, brandId).some((hit) => hit.reason === "subject"))
    .slice(0, 4)
    .map((line) => line.slice(0, 60));
  const repeat = brandSubjectHits(body, brandId).filter((hit) => hit.reason === "repeat").map((hit) => hit.snippet);
  return [...bad, ...repeat];
}

/**
 * 機械式修正品牌當主詞：只處理「句首品牌名 + 動詞」這種文法上一定可以直接換成「我」的位置，
 * 不碰句中的其他用法，避免改出不通的句子。AI 重寫失敗時當最後一道保險。
 */
export function rewriteBrandSubject(text: string, brandId?: string): { text: string; fixes: string[] } {
  let out = String(text || "");
  const fixes: string[] = [];
  for (const name of namesFor(brandId)) {
    const re = new RegExp(`(^|[\\n。！？，；：「『【（])${name}(?=[^的」』）\\n#＃])`, "g");
    out = out.replace(re, (_match, lead: string) => {
      if (!fixes.length) fixes.push(`「${name}」當主詞，已改成艾瑞克的第一人稱「我」`);
      return `${lead}我`;
    });
  }
  return { text: out, fixes };
}

/**
 * 機械式自動修正：不改變原意，只處理有明確規則的問題。回傳修正後文字與修正清單。
 * 1. 移除含免責聲明的整句  2. 移除跨篇預告整句  3. 品牌縮寫改全名  4. 清掉只剩標點的殘行  5. 壓縮多餘空行
 */
export function applyMechanicalFixes(text: string): { text: string; fixes: string[] } {
  const fixes: string[] = [];
  let out = String(text || "");
  const lines = out.split("\n");
  const kept: string[] = [];
  let removed = 0;
  let finalLineIndex = lines.length - 1;
  while (finalLineIndex >= 0 && !lines[finalLineIndex].trim()) finalLineIndex -= 1;
  for (const [index, line] of lines.entries()) {
    const isFinalD8Disclaimer = index === finalLineIndex && line.trim() === D8_FICTION_DISCLAIMER;
    if (!DISCLAIMER.test(line) || isFinalD8Disclaimer) { kept.push(line); continue; }
    const sentences = line.split(/(?<=[。！？])/);
    const rest = sentences.filter((sentence) => !DISCLAIMER.test(sentence)).join("").trim();
    removed += sentences.length - sentences.filter((sentence) => !DISCLAIMER.test(sentence)).length || 1;
    if (rest) kept.push(rest);
  }
  if (removed) { fixes.push(`移除 ${removed} 句免責聲明`); out = kept.join("\n"); }
  // 跨篇預告整句移除，規則與免責聲明同一套
  let teasers = 0;
  out = out.split("\n").map((line) => {
    if (!NEXT_POST_TEASER.test(line)) return line;
    const sentences = line.split(/(?<=[。！？])/);
    const stay = sentences.filter((sentence) => !NEXT_POST_TEASER.test(sentence));
    teasers += sentences.length - stay.length;
    return stay.join("").trim();
  }).join("\n");
  if (teasers) fixes.push(`移除 ${teasers} 句下一篇預告`);
  let foreignTitles = 0;
  BOOK_FOREIGN_NAME.lastIndex = 0;
  out = out.replace(BOOK_FOREIGN_NAME, (_m, title: string) => { foreignTitles++; return title; });
  BOOK_FOREIGN_CLAUSE.lastIndex = 0;
  out = out.replace(BOOK_FOREIGN_CLAUSE, (m: string) => {
    foreignTitles++;
    return m.trimEnd().endsWith("。") ? "。" : "";
  });
  if (foreignTitles) fixes.push(`拿掉書名的英文原名 ${foreignTitles} 處`);
  let abbrev = 0;
  out = out.replace(BRAND_ABBREV, (_m, code: string) => { abbrev++; return BRAND_FULL[code]; });
  if (abbrev) fixes.push(`品牌縮寫改全名 ${abbrev} 處`);
  const before = out;
  out = out.split("\n").filter((line) => !/^\s*[，、,.。；;：:]+\s*$/.test(line)).join("\n");
  if (out !== before) fixes.push("清掉只剩標點的殘行");
  out = out.replace(/\n{3,}/g, "\n\n").trim();
  // 標題被【】整段包住：那是提示詞樣板的格式被模型抄進標題，不是內容的一部分。
  // 2026-10-30 實例：ABL 排到「【長照的兩種放手，承認有限不等於放棄】」。
  // 【需補：…】與【保留區塊1】是有意義的標記，不可以拆。
  const head = out.split("\n");
  const firstIndex = head.findIndex((line) => line.trim());
  if (firstIndex >= 0) {
    const title = head[firstIndex].trim();
    if (/^【[^【】]+】$/.test(title) && !/需補|保留區塊/.test(title)) {
      head[firstIndex] = title.slice(1, -1).trim();
      out = head.join("\n");
      fixes.push("標題被【】包住，已拆掉外層括號");
    }
  }
  return { text: out, fixes };
}

/** 亂碼、壞稿與 AI 殘留 */
export function checkGarbled(text: string): GateIssue[] {
  const issues: GateIssue[] = [];
  const body = String(text || "");
  const add = (level: GateLevel, code: string, message: string) => issues.push({ level, code, message });
  if (!body.trim()) { add("block", "empty", "內容是空的"); return issues; }
  if (body.includes("�")) add("block", "replacement_char", "含有亂碼字元（�），編碼可能壞掉");
  if (MOJIBAKE.test(body)) add("block", "mojibake", "含有編碼錯亂的殘留字串（例如 Ã、â€）");
  if (CONTROL_CHARS.test(body)) add("block", "control_char", "含有不可見的控制字元");
  if (/"(threads|instagram|slides)"\s*:/.test(body) || /^\s*[\[{]\s*"/.test(body)) add("block", "json_leak", "內容像是未處理的程式回傳格式（JSON 殘留）");
  if (AI_PREFIX.test(body) || AI_ANYWHERE.test(body)) add("block", "ai_chatter", "含有 AI 的說明或客套話，不是正文");
  if (PLACEHOLDER.test(body)) add("block", "placeholder", "含有未處理的標記或預留字樣（例如【】、TODO、null）");
  if (/([一-鿿A-Za-z0-9])\1{5,}/.test(body)) add("block", "repeat_run", "同一個字連續重複太多次，可能是生成壞掉");
  const lines = body.split(/\n+/).map((line) => line.trim()).filter((line) => line.length >= 12);
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line)) { add("warn", "duplicate_line", "同一段文字重複出現，確認不是生成重複"); break; }
    seen.add(line);
  }
  const simplified = new Set(body.split("").filter((ch) => SIMPLIFIED_SET.has(ch)));
  if (simplified.size >= 3) add("block", "simplified_chars", `混入簡體字：${[...simplified].slice(0, 6).join("")}`);
  else if (simplified.size > 0) add("warn", "simplified_chars", `可能有簡體字：${[...simplified].join("")}`);
  const trimmed = body.trim();
  // 貼文結尾通常是主題標籤行（例如「生命數字 #自我探索 #人生節奏」），那不是正文。
  // 判斷文章完不完整之前要先把它拿掉，否則每一篇都會被誤報「結尾沒有標點」。
  const isTagLine = (line: string) => /[#＃]/.test(line) && !/[。！？，；：]/.test(line);
  const kept = trimmed.split("\n");
  while (kept.length && (!kept[kept.length - 1].trim() || isTagLine(kept[kept.length - 1]))) kept.pop();
  const ending = kept.join("\n").trim() || trimmed;
  if (ending.length > 120 && TRAILING_BAD.test(ending)) add("block", "truncated", "結尾停在逗號或冒號，文章可能被截斷");
  else if (ending.length > 120 && /[一-鿿]$/.test(ending)) add("warn", "no_end_punctuation", "結尾沒有標點，請確認文章是否完整");
  return issues;
}

/** 格式規範：破折號、Markdown、長度 */
export function checkFormat(text: string, platform: GatePlatform): GateIssue[] {
  const issues: GateIssue[] = [];
  const body = String(text || "");
  const limit = PLATFORM_LIMITS[platform];
  if (DASHES.test(body)) issues.push({ level: "block", code: "dash", message: "含有破折號，品牌文案一律不可使用" });
  if (hasInvalidDisclaimer(body)) issues.push({ level: "block", code: "disclaimer", message: "含有不在全文最後一行的免責聲明；D8 只允許最後一行是指定聲明" });
  BOOK_FOREIGN_NAME.lastIndex = 0;
  BOOK_FOREIGN_CLAUSE.lastIndex = 0;
  if (BOOK_FOREIGN_NAME.test(body) || BOOK_FOREIGN_CLAUSE.test(body)) issues.push({ level: "block", code: "book_foreign_name", message: "出現書的英文原名，書名只用中文寫法" });
  BOOK_FOREIGN_NAME.lastIndex = 0;
  BOOK_FOREIGN_CLAUSE.lastIndex = 0;
  if (FLATTENED_TABLE.test(body)) issues.push({ level: "block", code: "flattened_table", message: "表格被壓平成逗號串接（句末標點後面緊接逗號），請改成一行一句或標籤加冒號" });
  if (STRUCTURE_MARKER.test(body)) issues.push({ level: "block", code: "structure_marker", message: "有單獨成行的結構標記（例如結尾、正文），那是生成時的殘留，不是內容" });
  BRAND_ABBREV.lastIndex = 0;
  if (BRAND_ABBREV.test(body)) issues.push({ level: "warn", code: "brand_abbrev", message: "出現品牌縮寫（ABL、NAS、I8），對外請用全名" });
  BRAND_ABBREV.lastIndex = 0;
  const voice = brandSubjectHits(body);
  // 2026-11-26 從警告提升成擋下。
  // 原本列為警告，是怕既有已排程的舊稿整批發不出去。實際量過：待發的 FB、IG、Threads
  // 共 256 筆，命中 0 筆，所以沒有這個風險。真正的代價在官網文章，268 篇裡有 18 篇命中。
  // 但維持警告更糟：這種文章會通過品管上線，然後編輯 AI 把三個平台一起擋下，一篇都發不出去。
  // 改成擋下之後，官網文章生不出來，FB、IG、Threads 照常發，損失小很多。
  if (voice.length) issues.push({ level: "block", code: "brand_voice", message: `品牌名稱不可當主詞發言（例如「${voice[0].snippet}」），請改成艾瑞克的第一人稱或客觀陳述` });
  if (MARKDOWN.test(body)) issues.push({ level: "block", code: "markdown", message: "含有 Markdown 符號，社群平台不支援" });
  if (body.length > limit) issues.push({ level: "block", code: "too_long", message: `超過 ${platform} 字數上限 ${limit}（目前 ${body.length}）` });
  return issues;
}

const bigrams = (text: string): Set<string> => {
  const chars = text.replace(/[^一-鿿A-Za-z0-9]/g, "");
  const set = new Set<string>();
  for (let i = 0; i < chars.length - 1; i++) set.add(chars.slice(i, i + 2));
  return set;
};

/** 與母稿一致：不新增母稿沒有的數字，主題沒有偏離 */
export function checkConsistency(master: string, derived: string): GateIssue[] {
  const issues: GateIssue[] = [];
  const masterNumbers = new Set(master.match(/\d{2,}/g) || []);
  const invented = [...new Set(derived.match(/\d{2,}/g) || [])].filter((n) => !masterNumbers.has(n));
  if (invented.length) issues.push({ level: "warn", code: "new_numbers", message: `出現母稿沒有的數字：${invented.slice(0, 5).join("、")}，可能是編造` });
  const CN_AMOUNT = /[一二兩三四五六七八九十百千萬]+(?:年|歲|個月|倍|成|萬|元|人|次|天|週)/g;
  const masterAmounts = new Set(master.match(CN_AMOUNT) || []);
  const inventedAmounts = [...new Set(derived.match(CN_AMOUNT) || [])].filter((n) => !masterAmounts.has(n));
  if (inventedAmounts.length) issues.push({ level: "warn", code: "new_amounts", message: `出現母稿沒有的數量說法：${inventedAmounts.slice(0, 5).join("、")}，請確認不是編造` });
  const derivedGrams = bigrams(derived);
  if (derivedGrams.size >= 30) {
    const masterGrams = bigrams(master);
    let hit = 0;
    for (const gram of derivedGrams) if (masterGrams.has(gram)) hit++;
    const ratio = hit / derivedGrams.size;
    if (ratio < 0.2) issues.push({ level: "block", code: "topic_drift", message: `與母稿幾乎對不上（重疊 ${Math.round(ratio * 100)}%），主題可能偏離` });
    else if (ratio < 0.4) issues.push({ level: "warn", code: "topic_drift", message: `與母稿重疊偏低（${Math.round(ratio * 100)}%），請確認沒有偏題` });
  }
  return issues;
}

export interface GateOptions { platform: GatePlatform; master?: string; brandId?: string }

/** 一次跑完所有機械檢查 */
/**
 * 用「我們」替品牌發言。只提醒不擋稿。
 *
 * 2026-10-29 實例：官網文章結尾寫「在平衡空間的自我探索裡，我們透過生命數字看見自己的慣性」。
 * 品牌名在這裡是合法的（當地點），擋不到；真正的問題是同一句的「我們」聽起來像品牌在說話。
 * 「我們常以為自己在等待一個轉折點」這種泛指所有人的用法是好文案，所以只在同一句出現品牌名時才提醒。
 */
export function brandWeSpeak(text: string, brandId?: string): string[] {
  const body = String(text || "");
  const own = brandId ? BRAND_FULL[String(brandId).toUpperCase()] : "";
  const names = own ? [own] : BRAND_NAMES;
  const out: string[] = [];
  for (const sentence of body.split(/[。！？\n]/)) {
    if (!sentence.includes("我們")) continue;
    if (!names.some((name) => sentence.includes(name))) continue;
    out.push(sentence.trim().slice(0, 60));
  }
  return [...new Set(out)];
}

/**
 * 把虛構人物寫成作者親身接觸過的真實客戶。只提醒不擋稿。
 *
 * 2026-10-29 實例：IG 寫「她跟我說」、Threads 寫「她告訴我」、IG 寫「我一開始以為只要陪她整理」。
 * 艾瑞克的規則是人物可以虛構、可以有名字，但不可以說成真實客戶或真實個案。
 * 真實去識別化案例也會用同樣句型，所以這條只提醒、交給審稿端判斷，不擋稿。
 */
const WITNESS_PATTERNS: RegExp[] = [
  /(她|他|[\u4e00-\u9fa5]{1,3}(?:小姐|先生|女士))(?:當初)?(?:跟|對|向)我(?:說|提|講|聊)/g,
  /(她|他|[\u4e00-\u9fa5]{1,3}(?:小姐|先生|女士))告訴我/g,
  /我[^。！？\n]{0,12}?(?:陪|帶|接)(?:著|過)?(她|他|[\u4e00-\u9fa5]{1,3}(?:小姐|先生|女士))/g,
  /我[^。！？\n]{0,12}?(?:接觸|遇|陪|服務|看)(?:過)?(?:不少|很多|許多|幾個)?(?:這樣|類似|同樣)的(?:個案|案例|客戶|經歷)/g,
  /某位客戶(?:說|提到|告訴我)/g,
];

export function fictionAsRealClient(text: string): string[] {
  const body = String(text || "");
  const out: string[] = [];
  for (const pattern of WITNESS_PATTERNS) {
    pattern.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = pattern.exec(body)) !== null) {
      const start = Math.max(0, hit.index - 12);
      out.push(body.slice(start, hit.index + hit[0].length + 12).replace(/\n/g, " ").trim());
      if (out.length > 8) break;
    }
  }
  return [...new Set(out)];
}

/**
 * 標題好不好讀。只提醒不擋稿。
 *
 * 2026-10-29 實例：「簽下離婚協議那天，她把客廳十九年份的日曆一張張撕下來，沒有勇氣不是
 * 留下來的原因」。兩個否定詞疊在一起，加上三個短句黏成一長串，要讀三遍才知道在說什麼。
 * 標題是讀者唯一一定會看到的那一行，所以單獨檢查它。
 */
const TITLE_NEGATIONS = /不是|不會|不能|不用|沒有|不必|並非|未必/g;

export function hardToReadTitle(text: string): string {
  const title = String(text || "").split("\n").map((line) => line.trim()).find(Boolean) || "";
  if (!title) return "";
  // 標題不該有【】。整段被包住的情況由機械修正拆掉，拆不掉的（例如只有單邊）在這裡提醒。
  if (/[【】]/.test(title)) return `標題出現【】這類標記（${title.slice(0, 30)}），那是提示詞樣板的格式，不是標題的一部分`;
  TITLE_NEGATIONS.lastIndex = 0;
  const negations = title.match(TITLE_NEGATIONS) || [];
  const clauses = title.split(/[，,、]/).map((part) => part.trim()).filter(Boolean);
  if (negations.length >= 2) return `標題有兩個否定詞（${[...new Set(negations)].join("、")}），讀者要讀兩遍才懂，建議正面說`;
  if (clauses.length >= 3) return `標題有 ${clauses.length} 個短句黏成一串，建議收到兩句以內`;
  if (title.length > 42) return `標題 ${title.length} 字偏長，建議收到 40 字以內`;
  return "";
}

export function runQualityGate(text: string, options: GateOptions, erickBrand = options.brandId || ""): GateIssue[] {
  const issues = [...checkGarbled(text), ...checkFormat(text, options.platform)];
  if (options.platform === "facebook" || options.platform === "threads") {
    for (const code of erickHardIssues(checkErickRules(text, erickBrand).hits)) {
      issues.push({ level: "block", code, message: code });
    }
  }
  // 標題只在 FB 主稿與官網文章有意義，社群短稿與圖卡沒有獨立標題
  if (options.platform === "facebook" || options.platform === "website") {
    const titleIssue = hardToReadTitle(text);
    if (titleIssue) issues.push({ level: "warn", code: "title_readability", message: titleIssue });
  }
  const weSpeak = brandWeSpeak(text, options.brandId);
  // 2026-11-26 一起從警告提升成擋下，理由同 brand_voice。
  if (weSpeak.length) issues.push({ level: "block", code: "brand_we", message: `用「我們」替品牌發言：${weSpeak.slice(0, 2).join("｜")}` });
  const witness = fictionAsRealClient(text);
  if (witness.length) issues.push({ level: "warn", code: "fiction_as_client", message: `把人物寫成親身接觸過的真實個案：${witness.slice(0, 2).join("｜")}。人物可以虛構，但不可以說成真實客戶` });
  if (options.master && options.platform !== "facebook") issues.push(...checkConsistency(options.master, text));
  return issues;
}

export const gateBlockers = (issues: GateIssue[]): GateIssue[] => issues.filter((issue) => issue.level === "block");
export const gateWarnings = (issues: GateIssue[]): GateIssue[] => issues.filter((issue) => issue.level === "warn");
export const gateMessage = (issues: GateIssue[]): string => issues.map((issue) => issue.message).join("；");

/**
 * 單一入口：所有「寫入排程、發布」的路徑都先過這裡。
 * 先機械修正（免責聲明、品牌縮寫、破折號、Markdown），再跑品管關卡；
 * 還有 block 的就拒絕，不再依賴任何一個 AI 記得規範。
 */
export function enforceCopyRules(text: string, platform: GatePlatform, master?: string): { text: string; fixes: string[]; blockers: GateIssue[]; warnings: GateIssue[]; voice: VoiceReport } {
  const fixed = applyMechanicalFixes(String(text || ""));
  const issues = runQualityGate(fixed.text, { platform, master });
  return { text: fixed.text, fixes: fixed.fixes, blockers: gateBlockers(issues), warnings: gateWarnings(issues), voice: voiceReport(fixed.text) };
}

export interface VoiceReport {
  /** 品牌當主詞的違規片段。空陣列代表說話的人沒問題。 */
  hits: string[];
  /** 機械式修正後的建議版本。沒有違規時等於原文。 */
  suggestion: string;
}

/**
 * 說話的人專用報告，給編輯 AI（Paperclip）與 n8n 用。
 *
 * 2026-11-26 起發布閘已把 brand_voice 列為 block（量過待發佇列 256 筆命中 0 筆，沒有舊稿風險）。
 * 審稿階段仍然需要這份獨立報告，審稿端只要看 hits 是不是空的。
 */
export function voiceReport(text: string, brandId?: string): VoiceReport {
  const body = String(text || "");
  const hits = brandSubjectHits(body, brandId).map((hit) => hit.snippet);
  return { hits, suggestion: hits.length ? rewriteBrandSubject(body, brandId).text : body };
}
