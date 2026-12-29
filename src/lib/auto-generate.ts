import { checkErickRules, erickMinorTitles, erickRewriteReasons, erickRuleMetadata } from "@/data/skills/erick-corrections";
// 自動產文的共用核心：挑標題型與開場型、組提示詞、呼叫 AI、清理、檢查。
// 自動流水線（tick）與重新優化（reoptimize）共用同一份，避免兩條路規則走鐘。
// 只給伺服器端使用。這裡不碰資料庫寫入，由呼叫端決定要不要存。

import { callErickCOO, callSeoOptimizer, getAIConfig } from "@/lib/ai-provider";
import { stripDashes, stripDiagramBlocks, stripMarkdown } from "@/lib/plain-text";
import { splitPostReminders } from "@/lib/post-reminders";
import { blockingIssues, checkGenreText } from "@/lib/genre-check";
import { PROMPT_VERSION, buildGenreDirective, genreAllowedForBrand, readGenreFromPrompt, type BrandKey } from "@/data/skills/genres";
import { BODY_ENTRY_GENRE_ID, findBodyEntrySeed, FOLLOW_THROUGH_GENRE_ID, pickRecipeStructure, readRecipeGroup, recipeChecksFor } from "@/data/skills/recipe-genres";
import { GENRE_STRUCTURES } from "@/data/skills/genre-structures";
import {
  buildTitleDirective, detectTitleStyle, pickTitleStyle, readTitleStyleFromPrompt,
  repeatedStyleWarning, TITLE_STYLES, type TitleStyleId,
} from "@/data/skills/title-styles";
import {
  bannedOpeningWarning, buildOpeningDirective, detectOpeningStyle, OPENING_STYLES,
  pickOpeningStyle, readOpeningStyleFromPrompt, repeatedOpeningWarning, type OpeningStyleId,
} from "@/data/skills/opening-styles";
import { buildSubheadDirective, subheadWarning } from "@/data/skills/subhead-rules";
import { buildFlowCheckPrompt, buildFlowStructureDirective, FLOW_STRUCTURES, flowStructureNote, normalizeFlowCheck, pickFlowStructure, readFlowStructureFromPrompt, readFlowStructureNote } from "@/data/skills/flow-structures";
import { amplifierFromText, pickAmplifier, readAmplifierFromPrompt, TITLE_AMPLIFIERS, type AmplifierId } from "@/data/skills/title-amplifiers";
import { applyMechanicalFixes, brandSubjectHits, citedBookTitles, fictionAsRealClient, gateBlockers, gateWarnings, hardToReadTitle, rewriteBrandSubject, runQualityGate, stripUnapprovedCitations, unverifiedCitations, vagueResearchClaim } from "@/lib/quality-gate";
import { loadApprovedCitationTitles } from "@/lib/citation-library";
import { chooseKnowledgeSource } from "@/lib/derivatives-ai";
import { allowedCitationFromTitles, buildCitationDirective, type VerifiedCitation } from "@/data/skills/citation-rules";
import { getCitationName } from "@/data/skills/story-argument";
import { buildRevisePrompt } from "@/data/skills/revise-prompt";
import { checkNumerologyText, findFactItem, NUMEROLOGY_GENRE_ID, numerologyNote, pickNumerologyStructure, readNumerologyNote } from "@/data/skills/numerology-compare";
import { flowBrandFrom } from "@/data/skills/flow-structures";
import { buildExampleRewritePrompt } from "@/data/skills/example-rewrite-prompt";
import { brandVoiceSentences } from "@/lib/auto-multiplatform";
import { pipelineDb } from "@/lib/auto-pipeline-server";
import { cardHeadline } from "@/lib/article-image.mjs";
import { AUTO_PIPELINE_CARD_SIZE } from "@/lib/card-layout.mjs";
import { renderCardJpeg } from "@/lib/card-render-server";
import { uploadPublicJpeg } from "@/lib/social-image-server";
import { getPipelineProvider } from "@/lib/ai-setting-server";
import { buildProjectFactsDirective } from "@/lib/projects-server";
import { buildWritingRulesPrompt } from "@/data/skills/writing-rules";
import { countComparisonPhrases, findComparisonPhraseSentences, THREADS_COMPARISON_RULE } from "@/data/skills/threads-method";
import { buildContentRewritePrompt, buildFacebookContentReviewPrompt, classifyFinalReviewSeverity, findUnsupportedFactStatements, minorReviewRuleTitles, parseContentReview, reviewWithRewrites, validateA3Evidence, validateFactReviewEvidence, type FinalReviewSeverity } from "@/data/skills/threads-content-review";
import { callConfiguredTextModelOnce, callStoryRevisionText, parseStoryRevisionContent } from "@/lib/ai-text";
import { reviewArticle, type ArticleReviewResult } from "@/lib/article-review";
import { repairNamedSentences, sentenceRepairTargets, type SentenceRepairSummary } from "@/lib/sentence-repair";
import { buildOfflineStoryDraft, buildStoryBlueprintAuditPrompt, buildStoryBlueprintPrompt, buildStoryCraftPrompt, filterStoryFictionFacts, isStoryPreviewOfflineAllowed, missingStoryBlueprintSteps, normalizeStoryBlueprintAudit, replaceStoryParagraph, storyAbstractWordIssues, storyBodyParagraphs, storyHardIssues, type StoryBlueprint, type StorySelection } from "@/data/skills/story-craft";
import { appendD8Disclaimer, isExactFinalD8Disclaimer, removeFinalD8Disclaimer } from "@/data/skills/d8-rules";
import { checkD8ProgramRules, MOVIE_CARDS, findMovieCard, movieCardDirective, moviePlotRatioWarning, type D8ProgramCheck, type MovieCard } from "@/data/skills/movie-cards";

/**
 * 規則版本。改了標題型、開場型、小標規則或說話的人規則時要調高。
 * 會寫進任務的 warnings，用來分辨哪些已排程的文章還是用舊規則寫的。
 */
export const RULES_VERSION = "rules-2026-11-13";
export const RULES_VERSION_PREFIX = "規則版本：";
export const rulesVersionNote = (version = RULES_VERSION): string => `${RULES_VERSION_PREFIX}${version}`;

/** 這篇稿子是不是用目前這版規則寫的 */
export function isCurrentRules(warnings: unknown): boolean {
  const list = Array.isArray(warnings) ? warnings : [];
  return list.some((item) => typeof item === "string" && item === rulesVersionNote());
}

export const VOICE_DIRECTIVE = [
  "【說話的人】這是整篇最重要的規則，違反就整篇作廢。",
  "文章是艾瑞克這個人在說話，不是品牌在說話。全文只能用兩種人稱：艾瑞克的第一人稱（我），或不指名的客觀陳述。",
  "品牌名稱只有兩種合法用法：當地點（「我在平衡空間帶過一個案子」），或當服務名稱（「平衡空間的生命數字」）。",
  "品牌名稱後面不可以接任何動詞，不管是哪個動詞都不行。也不可以用「我們」替品牌發言。標題裡不要出現品牌名稱。",
  "品牌名稱全文最多出現一次。",
  "錯誤寫法與正確寫法對照：",
  "「平衡空間想在這裡停一下，問一個問題」要寫成「我想在這裡停一下，問一個問題」",
  "「平衡空間邀請你問自己一個問題」要寫成「你可以問自己一個問題」",
  "「初八企業顧問談現金流分層管理」要寫成「現金流要分層管理」",
  "「艾伯林量子調頻提醒你」要寫成「這裡要提醒你」",
  "「平衡空間的生命數字，做的就是這件事」要寫成「生命數字做的就是這件事」",
  "只輸出社群貼文純文字，不要附流程圖、圖表或任何程式碼區塊。",
].join("\n");

export const BRAND_NAMES = { nas: "平衡空間", abl: "艾伯林量子調頻", i8: "初八企業顧問", erick: "Erick 個人品牌" } as const;
/**
 * 取查證過的出處。
 *
 * 有台灣中文版的書（zh_status = confirmed）用中文書名與中文作者名，只寫主書名。
 * 2026-11-13 起，沒有中文版的書（zh_status = no_zh_edition）直接用英文原書名與英文作者，
 * 不讓模型自己翻譯書名。之前 Atlas of the Heart 被翻成《心的地圖集》，引了一本不存在的書。
 *
 * 其他狀態（還沒查證）寧可這篇不引用。知識庫暫時不可用時回 null，該篇就不准引用，不會因此生成失敗。
 */
export async function loadCitationSource(topic: string): Promise<{ citation: VerifiedCitation | null; content: string; banned: string[]; reason: string }> {
  try {
    const source = await chooseKnowledgeSource(topic, await getPipelineProvider());
    if (!source.citation) return { citation: null, content: "", banned: [], reason: source.reason || "選書步驟沒有回傳出處" };
    const note = source.note as { title?: string; author?: string; title_zh?: string | null; author_zh?: string | null; zh_status?: string | null } | null;
    const name = getCitationName(note ? { title: note.title, author: note.author, title_zh: note.title_zh ?? null, author_zh: note.author_zh ?? null, zh_status: note.zh_status } : null);
    if (!name) {
      return { citation: null, content: "", banned: [], reason: `選到的書還沒查證中文版（書名「${String(note?.title_zh || note?.title || "空")}」、狀態 ${note?.zh_status || "空"}）` };
    }
    // 用中文時，英文原名不可以出現；用英文時，資料表裡沒查證過的中文譯名不可以出現
    const banned = (name.lang === "zh" ? [source.citation.title, source.citation.author] : [note?.title_zh, note?.author_zh])
      .map((value) => String(value || "").trim())
      .filter((value) => value.length > 1 && value !== name.title && value !== name.author);
    return { citation: { title: name.title, author: name.author }, content: source.content, banned, reason: "" };
  } catch (error) {
    return { citation: null, content: "", banned: [], reason: error instanceof Error ? error.message.slice(0, 160) : "取出處失敗" };
  }
}

export const brandNameOf = (brandId: string): string =>
  BRAND_NAMES[brandId as keyof typeof BRAND_NAMES] || "Erick 個人品牌";

export const firstLine = (text: unknown): string =>
  String(text || "").split("\n").map((line) => line.trim()).filter(Boolean)[0] || "";

/** 標題後面第一個有內容的段落，跳過單獨一行的小標 */
export const firstParagraph = (text: unknown): string => {
  const lines = String(text || "").split("\n").map((line) => line.trim()).filter(Boolean).slice(1);
  return lines.find((line) => line.length > 24 || /[。！？]/.test(line)) || lines[0] || "";
};

const CARD_BRAND_IDS: Record<string, string> = { nas: "brand_b_nas", abl: "brand_c_abl", i8: "brand_a_i8", erick: "personal_brand" };

/** 用文案第一行做 FB 橫式品牌圖卡。失敗只回傳 null，不影響排程。 */
export async function makeCardUrl(brandId: string, content: string): Promise<{ url: string | null; error?: string }> {
  try {
    const headline = cardHeadline(content);
    if (!headline) return { url: null, error: "找不到可放在圖卡上的標題" };
    const jpeg = await renderCardJpeg({ brandId: CARD_BRAND_IDS[brandId] || "personal_brand", text: headline, index: 1, total: 1, sceneDataUri: null, size: AUTO_PIPELINE_CARD_SIZE });
    return { url: await uploadPublicJpeg(jpeg, brandId) };
  } catch (error) {
    return { url: null, error: error instanceof Error ? error.message.slice(0, 120) : "圖卡失敗" };
  }
}

export const AMPLIFIER_PREFIX = "標題強化：";
export const amplifierNote = (id: AmplifierId): string => `${AMPLIFIER_PREFIX}${TITLE_AMPLIFIERS[id].name}`;
/** 從任務的 warnings 讀回上一次用了哪個強化手法 */
export function readAmplifierNote(warnings: unknown): AmplifierId | null {
  const list = Array.isArray(warnings) ? warnings : [];
  const hit = list.find((item) => typeof item === "string" && item.startsWith(AMPLIFIER_PREFIX));
  return typeof hit === "string" ? amplifierFromText(hit.slice(AMPLIFIER_PREFIX.length)) : null;
}

export interface StyleHistory {
  titles: Array<TitleStyleId | null>;
  openings: Array<OpeningStyleId | null>;
  amplifiers: Array<AmplifierId | null>;
  /** 同品牌最近幾篇用過的流量結構代號，由近到遠。舊資料沒有就是空陣列 */
  structures?: Array<string | null>;
  /** 前面最近幾篇有沒有引用書，由近到遠 */
  cites?: boolean[];
}

/**
 * 同品牌鄰近幾篇的寫法，由近到遠。讀不到就當作沒有，不影響生成。
 *
 * 2026-11-14：以前取的是「排程最晚的六篇」，重寫一批時看到的不是這篇前後的文章，
 * 結果一批 11 篇有 7 篇都是 J1。給了 aroundIso 就改看這篇前面最近的六篇，
 * 結構另外再加上後面最近的四篇，前後都不重複。
 */
type HistoryRow = { draft_content: string | null; warnings: unknown };

export async function recentStyleHistory(brandId: string, excludeJobId?: string, aroundIso?: string | null): Promise<StyleHistory> {
  try {
    const exclude = excludeJobId ? `&id=neq.${encodeURIComponent(excludeJobId)}` : "";
    const base = `brand_id=eq.${encodeURIComponent(brandId)}&draft_content=not.is.null&status=neq.cancelled${exclude}&select=draft_content,warnings`;
    const around = aroundIso && Number.isFinite(new Date(aroundIso).getTime()) ? new Date(aroundIso).toISOString() : null;
    const before = await pipelineDb<HistoryRow[]>("auto_pipeline_jobs", `${base}${around ? `&scheduled_at=lte.${encodeURIComponent(around)}` : ""}&order=scheduled_at.desc&limit=6`);
    const after = around ? await pipelineDb<HistoryRow[]>("auto_pipeline_jobs", `${base}&scheduled_at=gt.${encodeURIComponent(around)}&order=scheduled_at.asc&limit=4`) : [];
    // 結構：前後交錯排，越近越前面
    const structures: Array<string | null> = [];
    for (let i = 0; i < Math.max(before.length, after.length); i += 1) {
      if (before[i]) structures.push(readFlowStructureNote(before[i].warnings));
      if (after[i]) structures.push(readFlowStructureNote(after[i].warnings));
    }
    return {
      titles: before.map((row) => detectTitleStyle(firstLine(row.draft_content))),
      openings: before.map((row) => detectOpeningStyle(firstParagraph(row.draft_content))),
      amplifiers: before.map((row) => readAmplifierNote(row.warnings)),
      structures,
      cites: before.map((row) => /《[^》]+》/.test(String(row.draft_content || ""))),
    };
  } catch { return { titles: [], openings: [], amplifiers: [], structures: [], cites: [] }; }
}

/**
 * 同品牌這一篇之前最近 9 篇：每篇是不是數字對照、用了事實表哪一項。由近到遠。
 * 讀不到就當作沒有，不影響生成。
 */
export async function recentNumerologyHistory(brandId: string, excludeJobId?: string, aroundIso?: string | null): Promise<{ flags: boolean[]; items: Array<string | null> }> {
  try {
    const exclude = excludeJobId ? `&id=neq.${encodeURIComponent(excludeJobId)}` : "";
    const around = aroundIso && Number.isFinite(new Date(aroundIso).getTime()) ? `&scheduled_at=lte.${encodeURIComponent(new Date(aroundIso).toISOString())}` : "";
    // 多取一些：比例只看最近兩篇，事實表要避開的是最近 9 篇「數字對照」用過的項目
    const rows = await pipelineDb<Array<{ warnings: unknown }>>("auto_pipeline_jobs", `brand_id=eq.${encodeURIComponent(brandId)}&draft_content=not.is.null&status=neq.cancelled${exclude}${around}&order=scheduled_at.desc&limit=40&select=warnings`);
    const notes = rows.map((row) => readNumerologyNote(row.warnings));
    return { flags: notes.map(Boolean), items: notes.filter((id): id is string => Boolean(id)).slice(0, 9) };
  } catch { return { flags: [], items: [] }; }
}

/**
 * 這一篇要不要給書。艾瑞克的規則是「不用每篇都有引用」。
 * 前面最近兩篇只要有一篇引用過，這篇就不給書，大約三篇引用一次。
 * 題目明確寫了【引用】就一定給；寫了【不引用】就一定不給。
 */
export function shouldOfferCitation(prompt: string, cites: boolean[] | undefined): boolean {
  const text = String(prompt || "");
  if (/【不引用】/.test(text)) return false;
  if (/【引用】/.test(text)) return true;
  return !(cites || []).slice(0, 2).some(Boolean);
}

export interface StylePlan { titleStyle: TitleStyleId; openingStyle: OpeningStyleId; amplifier: AmplifierId; structure: string; directive: string; genre?: ReturnType<typeof readGenreFromPrompt> }

/** 決定這一篇用哪個標題型與開場型，並組出附加指令。題目階段指定的優先。 */
export function planStyles(prompt: string, seed: string, history: StyleHistory, brandId = ""): StylePlan {
  const titleStyle = readTitleStyleFromPrompt(prompt) || pickTitleStyle(history.titles, seed);
  // 需要真實素材的開場型（引用權威、客戶原話）只有在提示詞帶了素材時才可能被挑中。
  // 「素材」兩個字太泛（「沒有附素材」也會中），只認明確的字樣，而且前面不能是否定詞。
  const hasMaterial = /(?<!(沒有|未|不|無|缺))(逐字稿|口述|原話|客戶說|學員說)/.test(String(prompt || ""));
  const openingStyle = readOpeningStyleFromPrompt(prompt) || pickOpeningStyle(history.openings, seed, hasMaterial);
  // 標題強化手法：Schwartz 的 38 種挑出 14 種，疊在標題型上面加力道，一次只用一個
  const amplifier = readAmplifierFromPrompt(prompt) || pickAmplifier(history.amplifiers, seed, titleStyle);
  // 品牌專用文體（數字對照只給平衡空間、身體入口只給艾伯林、貫徹只給初八）：別的品牌的題目就算寫了也當作沒指定文體
  const promptGenre = readGenreFromPrompt(prompt);
  const genre = promptGenre && !genreAllowedForBrand(promptGenre, flowBrandFrom(brandId || prompt) as BrandKey) ? null : promptGenre;
  // 流量結構（2026-11-13）：每篇都照目前流量結構庫寫。題目指定的優先，否則依品牌與文體輪替。
  // 結構本身就規定了開場，所以只有題目明確指定開場型時才保留開場型指令，避免兩套開場互相打架。
  const explicitOpening = Boolean(readOpeningStyleFromPrompt(prompt));
  // 數字對照只在 J3、J4、J5、D1、D5、C5、C7 之間輪替，避開最近 3 篇用過的型
  // 題目指定的結構不在七型之內時，數字對照不採用
  // 身體入口限 J2、J4、C7；貫徹限 D6、J6。題目指定的結構不在範圍內一樣不採用
  const explicitStructure = readFlowStructureFromPrompt(prompt);
  const limited = genre ? GENRE_STRUCTURES[genre] : undefined;
  const usableExplicit = limited && explicitStructure && !limited.includes(explicitStructure) ? null : explicitStructure;
  const limitedPick = genre === NUMEROLOGY_GENRE_ID
    ? pickNumerologyStructure(history.structures || [], seed)
    : limited ? pickRecipeStructure(limited, history.structures || [], seed) : null;
  const structure = usableExplicit || limitedPick || pickFlowStructure({
    brand: brandId || prompt,
    genre,
    recent: history.structures || [],
    seed,
    hasMaterial,
  });
  return {
    titleStyle, openingStyle, amplifier, structure, genre,
    directive: [
      buildTitleDirective(titleStyle, amplifier),
      explicitOpening ? buildOpeningDirective(openingStyle, titleStyle) : "",
      buildSubheadDirective("facebook"),
      genre ? buildGenreDirective(genre) : "",
      buildFlowStructureDirective(structure, brandId || prompt, { keepOpening: explicitOpening, noCitationStory: /【不引用】/u.test(prompt) }),
    ].filter(Boolean).join("\n\n"),
  };
}

/** 寫進任務 warnings，下一篇輪替用，對照檢視也靠它知道這篇用哪一型 */
export const structureNote = (id: string): string => flowStructureNote(id);
export const BODY_ENTRY_NOTE_PREFIX = "身體入口部位：";
export const FOLLOW_THROUGH_NOTE_PREFIX = "貫徹場面：";

export interface GenerateInput {
  brandId: string;
  prompt: string;
  seed: string;
  history: StyleHistory;
  /** 成效回流實驗的附加指令，沒有就不帶 */
  experimentDirective?: string;
  /** 階段專案事實表（雲端 dashboard_projects），有就附在 Maya 指令最後，價格與規則以此為準 */
  projectGuidelines?: string;
  /** 生成完第一版、還沒做 SEO 優化時呼叫，讓流水線可以先把草稿存起來。回傳 false 代表中止。 */
  onFirstDraft?: (draft: string) => Promise<boolean>;
  retry: <T>(run: () => Promise<T>) => Promise<T>;
  /** 每週故事稿的附加素材；沒有此欄位時維持一般 FB 流程。 */
  storyMode?: StorySelection & { material?: string; audience?: string; claim?: string; brand_rules?: string };
  /** 純預演可直接指定模型，避免為了讀取模型設定而碰 Supabase。 */
  modelProvider?: string;
  movieCard?: MovieCard | null;
  /** 只供預演指定第二輪模型；線上預設仍是 OpenAI 優先的修正路徑。 */
  storyRevisionProvider?: "openai" | "anthropic" | "gemini";
}

/** D8 的電影卡是事實查核依據，不只是給模型看的附加提示。 */
export function buildGenerateReviewSource(prompt: string, isD8: boolean, movieCard?: MovieCard | null): string {
  if (!isD8 || !movieCard) return prompt;
  return `${prompt}\n\n【D8 事實查核依據｜選定電影資料卡】\n${movieCardDirective(movieCard)}`;
}

export function normalizeFacebookLayout(text: string): string {
  const lines = String(text || "").split("\n");
  if (lines.length) lines[0] = lines[0].replace(/[【】]/gu, "");
  return lines.join("\n").replace(/\s*⇨\s*/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
}

export interface GenerateResult {
  draft: string;
  postReminders: string[];
  styleNotes: string[];
  fixes: string[];
  warnNotes: string[];
  /** 不是空字串就代表擋下來了 */
  blockedReason: string;
  titleStyle: TitleStyleId;
  openingStyle: OpeningStyleId;
  amplifier: AmplifierId;
  /** 流量結構代號 */
  structure: string;
  guardrailHits: ReturnType<typeof checkGenreText>["guardrailHits"];
  reviewPass: boolean | null;
  reviewFailedRuleIds: string[];
  finalReviewPass: boolean | null;
  finalFailedRuleIds: string[];
  experimentJson: ReturnType<typeof erickRuleMetadata> & Record<string, unknown>;
  finalSeverity: FinalReviewSeverity;
  minorReviewTitles: string[];
  rewriteCount: number;
  finalContrastCount: number;
  draftProvider: string;
  rewriteProviders: string[];
  repairProviders: string[];
  sentenceRepair?: Pick<SentenceRepairSummary, "repairs" | "comparison" | "title" | "opener" | "abstract" | "providers" | "skipped" | "notes" | "semanticFailures"> & { beforeComparisonCount: number; afterComparisonCount: number; passed: boolean; finalHardIssues: string[] };
  reviewHistory: Array<{ post: string; review: { pass: boolean; failedRuleIds: string[]; skippedRuleIds?: string[]; fix: string }; hardIssues: string[] }>;
  articleReview?: ArticleReviewResult;
  storyBlueprint?: StoryBlueprint;
  d8FlowCheck?: D8FlowAudit;
  cancelled?: true;
}

export interface D8FlowAudit {
  program: D8ProgramCheck;
  checkpointIssues: string[];
  movieFactIssues: string[];
  issues: string[];
  score: number;
  provider: string;
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  const text = String(value || "").trim();
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try {
    const parsed = JSON.parse(text.slice(first, last + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

async function auditD8Flow(text: string, movie: MovieCard, provider?: string): Promise<D8FlowAudit> {
  const program = checkD8ProgramRules(text, movie);
  const checkpointIssues: string[] = [];
  const movieFactIssues: string[] = [];
  let score = 0;
  let usedProvider = "unavailable";
  try {
    const prompt = [
      buildFlowCheckPrompt("D8", text),
      "【D8 電影資料卡】",
      movieCardDirective(movie),
      "除既有欄位外，必須再回傳 movie_facts：陣列中逐一列出正文每個電影情節句，格式為 {sentence, in_card}；sentence 必須是正文原句，in_card 只有在電影卡明確支持時才可為 true。卡片找不到的句子要列 false，不能自行補資料。",
      '輸出 JSON 時保留既有欄位，並加上 "movie_facts":[{"sentence":"","in_card":true}]。',
    ].join("\n\n");
    const raw = await callConfiguredTextModelOnce(prompt, provider || "openai");
    usedProvider = provider || "openai";
    const parsed = parseJsonObject(raw);
    const normalized = normalizeFlowCheck("D8", parsed, text, true);
    score = normalized.score;
    for (const checkpoint of normalized.checkpoints) {
      if (checkpoint.hit !== "yes") checkpointIssues.push(`D8 ${checkpoint.id} 未完成：${checkpoint.note || "找不到符合規則的原句"}${checkpoint.evidence ? ` 原句：「${checkpoint.evidence}」` : ""}`);
    }
    const facts = parsed && Array.isArray(parsed.movie_facts) ? parsed.movie_facts : null;
    if (!facts) {
      movieFactIssues.push("D8 電影情節查核沒有回傳逐句結果");
    } else {
      for (const item of facts) {
        const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
        const sentence = String(row.sentence || "").trim();
        if (sentence && row.in_card !== true && text.includes(sentence)) movieFactIssues.push(`D8 電影卡找不到這句情節：${sentence}`);
      }
    }
  } catch (error) {
    movieFactIssues.push(`D8 電影情節查核失敗：${error instanceof Error ? error.message.slice(0, 160) : "未知錯誤"}`);
  }
  const issues = [...program.issues, ...checkpointIssues, ...movieFactIssues];
  return { program, checkpointIssues, movieFactIssues, issues: [...new Set(issues)], score, provider: usedProvider };
}

function buildD8FlowRepairPrompt(text: string, movie: MovieCard, audit: D8FlowAudit): string {
  return [
    "【D8_FLOW_REPAIR_JSON_V1】只修正 D8 電影呼應文章，不要重寫成其他結構。",
    "缺少或錯誤項目：",
    ...audit.issues.map((issue) => `- ${issue}`),
    "只使用下面選定電影資料卡裡有的情節；可以保留一位虛構日常人物，有名字和一件具體的事，但不能寫成真實客戶，也不能加入統計、成效、年份、公司或店名。",
    movieCardDirective(movie),
    "D8 正文去除空白後必須 900 到 1500 字。前三句要出現片名或主角名；關鍵物件要在前半段出現並在最後三段回扣；要有電影以外、有名字的日常人物。",
    "不要使用「不是……是……」「不是因為……是因為……」「不是 A，是 B」，不要使用「我看過很多人」「我常看到的情況是」或其他群體泛稱。",
    "保留可以查證的電影情節與原本主題，刪掉卡片找不到的電影情節。只回傳 JSON：{\"social_copy\":\"完整 Facebook 正文\"}。",
    "上一版正文：\n" + text,
  ].join("\n\n");
}

function normalizeStoryBlueprint(value: unknown, fallbackTechnique: string): StoryBlueprint | null {
  const root = value && typeof value === "object" ? value as Record<string, unknown> : null;
  if (!root) return null;
  const technique = String(root.technique || fallbackTechnique).trim();
  const steps = Array.isArray(root.steps)
    ? root.steps.map((step) => {
        const row = step && typeof step === "object" ? step as Record<string, unknown> : {};
        return {
          name: String(row.name || "步驟").trim(),
          paragraphs: Array.isArray(row.paragraphs) ? row.paragraphs.map(Number).filter(Number.isFinite) : [],
          purpose: String(row.purpose || "").trim() || undefined,
        };
      }).filter((step) => step.name && step.paragraphs.length)
    : [];
  const callback = String(root.callback_detail || "").trim();
  if (!technique || steps.length < 3 || !callback) return null;
  return { technique, steps, callback_detail: callback };
}

async function createStoryBlueprint(input: {
  brand: string; technique: string; material: string; claim?: string; audience?: string; brandRules?: string; provider: string;
}, allowFallback: boolean): Promise<{ blueprint: StoryBlueprint; provider?: string; fallback: boolean }> {
  const fallback: StoryBlueprint = {
    technique: input.technique,
    steps: [
      { name: "現場", paragraphs: [1, 2], purpose: "把讀者放進可看見的動作或對話" },
      { name: "轉折", paragraphs: [3, 4], purpose: "讓同一個細節改變意思" },
      { name: "回扣", paragraphs: [5], purpose: "結尾回到前段的物件或動作" },
    ],
    callback_detail: "前段出現的物件或動作在結尾重新出現",
  };
  try {
    const response = await callStoryRevisionText(`SENTENCE_REPAIR_JSON_V1\n${buildStoryBlueprintPrompt(input)}\n只能回傳完整藍圖 JSON，不要呼叫其他供應商。`);
    const outer = parseJsonObject(response.text);
    const nested = outer?.replacement ?? outer;
    const blueprint = normalizeStoryBlueprint(typeof nested === "string" ? parseJsonObject(nested) : nested, input.technique);
    if (!blueprint) throw new Error("故事招式藍圖格式不完整");
    return { blueprint, provider: response.provider, fallback: false };
  } catch (error) {
    if (!allowFallback) throw error;
    console.warn("[story-blueprint] 模型藍圖失敗，使用保守備援：", error instanceof Error ? error.message.slice(0, 160) : "未知錯誤");
    return { blueprint: fallback, fallback: true };
  }
}

async function checkStorySentenceSemantics(input: {
  original: string; replacement: string; previous: string; next: string;
}): Promise<{ ok: boolean; reason?: string }> {
  const prompt = [
    "你是文章逐句修正的語意校對員，只判斷逐句替換是否保留原意且中文通順。",
    "原句與改句若把肯定改成否定、把原因對象改掉、遺漏必要語氣，或讀起來不通，meaning_preserved 必須是 false。",
    "只回傳 JSON：{\"meaning_preserved\":true或false,\"fluent\":true或false,\"reason\":\"不超過40字\"}。",
    `上一句：${input.previous || "（無）"}`,
    `原句：${input.original}`,
    `改句：${input.replacement}`,
    `下一句：${input.next || "（無）"}`,
  ].join("\n");
  const response = await callConfiguredTextModelOnce(prompt, "openai");
  const parsed = parseJsonObject(response);
  if (!parsed || parsed.meaning_preserved !== true || parsed.fluent !== true) {
    return { ok: false, reason: String(parsed?.reason || "語意未保留或句子不通").slice(0, 120) };
  }
  return { ok: true };
}

async function auditAndRepairStoryBlueprint(text: string, blueprint: StoryBlueprint): Promise<{ text: string; issues: string[]; providers: string[] }> {
  const prompt = buildStoryBlueprintAuditPrompt(text, blueprint);
  const response = await callConfiguredTextModelOnce(prompt, "openai");
  const parsed = parseJsonObject(response);
  const audit = normalizeStoryBlueprintAudit(parsed);
  const missing = missingStoryBlueprintSteps(blueprint, audit);
  if (!missing.length) return { text, issues: [], providers: ["openai"] };

  let repaired = text;
  const providers = ["openai"];
  for (const stepName of missing) {
    const step = blueprint.steps.find((item) => item.name === stepName);
    const auditStep = audit?.steps.find((item) => item.name === stepName);
    const paragraph = auditStep?.paragraph || step?.paragraphs[0] || 1;
    const paragraphs = storyBodyParagraphs(repaired);
    const current = paragraphs[paragraph - 1] || "";
    if (!current) continue;
    const repairPrompt = [
      "【STORY_BLUEPRINT_PARAGRAPH_REPAIR_JSON_V1】只重寫指定的一段，其他段落完全不動。",
      `招式步驟：${stepName}`,
      `這一步要完成：${step?.purpose || "照藍圖補上可見的故事動作"}`,
      `原段落：${current}`,
      "保留原本素材事實與語氣，只補上這一步需要的具體動作、物件或選擇。只回傳 JSON：{\"replacement\":\"完整替換段落\"}。",
    ].join("\n");
    try {
      const repairedResponse = await callStoryRevisionText(repairPrompt);
      if (!providers.includes(repairedResponse.provider)) providers.push(repairedResponse.provider);
      const replacement = String(parseJsonObject(repairedResponse.text)?.replacement || "").trim();
      if (replacement) repaired = replaceStoryParagraph(repaired, paragraph, replacement);
    } catch {
      // 保留原段落，並把藍圖缺步驟交給 major 檢查，不用模板補寫。
    }
  }
  return { text: repaired, issues: missing.map((step) => `故事稿招式藍圖未落實：${step}，需人工檢查並只重寫對應段落`), providers };
}

export function isSentenceRepairIssue(issue: string): boolean {
  return /全篇最多一次對比句|實際計數：\d+ 次|標題不可以用先否定再肯定|標題.*對比|段落不要用很多人、大多數人等開頭|erick_rule:E3-opener|故事稿抽象詞超過 1 次/u.test(issue);
}

export function hasSentenceRepairCandidates(issues: string[]): boolean {
  return issues.some(isSentenceRepairIssue);
}

/**
 * 產出一篇 Facebook 主稿：
 * Maya 生成 → SEO 優化（社群模式）→ 機械式修正 → 品牌當主詞與禁用詞重寫（最多兩次）→ 文體與品管檢查。
 */
export async function generateFacebookDraft(input: GenerateInput): Promise<GenerateResult> {
  const { brandId, prompt, seed, history, experimentDirective, projectGuidelines, onFirstDraft, retry, storyMode, movieCard, storyRevisionProvider } = input;
  const isStoryMode = Boolean(storyMode?.selected);
  // 只給本機明確指定的離線預演使用；正式流水線沒有模型時仍應失敗並進人工處理，不可默默產保底文。
  if (process.env.STORY_PREVIEW_OFFLINE === "1" && process.env.NODE_ENV === "production") {
    throw new Error("STORY_PREVIEW_OFFLINE 只允許測試環境，production 不可使用保底稿");
  }
  const offlineStory = isStoryMode && isStoryPreviewOfflineAllowed() && getAIConfig().provider === "mock";
  const modelProvider = input.modelProvider || await getPipelineProvider();
  const projectFacts = buildProjectFactsDirective(projectGuidelines);
  const brandName = brandNameOf(brandId);
  const plan = planStyles(prompt, seed, history, brandId);
  const isD8 = plan.structure === "D8" || /【本篇流量結構[^】]*D8/u.test(prompt);
  const selectedMovie = movieCard || (isD8 ? findMovieCard(String(prompt).match(/【電影】\s*([^\n]+)/u)?.[1] || "") : null);
  const blueprintResult = isStoryMode
    ? storyMode?.blueprint
      ? { blueprint: storyMode.blueprint, fallback: false as const }
      : await createStoryBlueprint({
          brand: brandId.toUpperCase(), technique: storyMode?.technique || "預期反轉：日常期待 → 具體落差 → 新理解",
          material: storyMode?.material || prompt, claim: storyMode?.claim, audience: storyMode?.audience, brandRules: storyMode?.brand_rules, provider: modelProvider || getAIConfig().provider,
        }, offlineStory)
    : null;
  const storyBlueprint = blueprintResult?.blueprint;
  const facebookWritingRules = buildWritingRulesPrompt("facebook");
  const base = experimentDirective ? `${prompt}\n\n${experimentDirective}` : prompt;
  const irisPrompt = `依據以下社群文案主題整理關鍵字，不得增加未提供事實：${prompt}`;
  // 引經據典只能用知識庫。拿不到出處就整篇禁止引用，不讓模型憑記憶補一本書上去。
  const offerCitation = !isStoryMode && shouldOfferCitation(prompt, history.cites);
  const source = offerCitation
    ? await loadCitationSource(prompt)
    : { citation: null, content: "", banned: [] as string[], reason: "輪空" };
  const citationDirective = buildCitationDirective(source.citation, source.content, readGenreFromPrompt(prompt) || undefined);
  const noCitationStoryDirective = /【不引用】/u.test(prompt)
    ? "【最高優先｜題目含不引用】不寫故事、案例或比喻，不補任何題目沒有的日期、天數、金額、人名、公司、機構、統計或事件。只用題目列出的三類資料與讀者自己的經營處境說明；要列步驟時，直接列每一步，不另造案例。今天可做的動作只可使用題目明確提供的數量。這條限制優先於前面的所有結構和文體指令。"
    : "";
  const facebookWritingPrompt = [
    base,
    plan.directive,
    "版面規則：標題移除【】樣板符號；正文不用⇨箭頭鏈，列流程時每步一行短句。",
    "寫作規則（依 Threads v2.2 相同分組，每條都要套用）：\n" + facebookWritingRules.join("\n"),
    VOICE_DIRECTIVE,
    citationDirective,
    projectFacts,
    noCitationStoryDirective,
    isStoryMode ? buildStoryCraftPrompt({ brand: brandId.toUpperCase(), technique: storyMode?.technique || "預期反轉：日常期待 → 具體落差 → 新理解", material: storyMode?.material || prompt, claim: storyMode?.claim, audience: storyMode?.audience, brandRules: storyMode?.brand_rules, feedback: storyMode?.feedback, blueprint: storyBlueprint }) : "",
    isD8 && selectedMovie ? `【選定電影資料卡】\n${movieCardDirective(selectedMovie)}\n以上是查證過的來源，不要刪、不要標需查證，也不要補卡片以外的情節。` : "",
  ].filter(Boolean).join("\n\n");
  /** 未查證的引用，外加文章裡出現的英文原名 */
  // 保留原本的比對入口：unverifiedCitations(text, source.citation)
  const citationProblems = (text: string): string[] => [
    ...unverifiedCitations(text, source.citation, isD8 && selectedMovie ? [selectedMovie.title] : []),
    ...source.banned.filter((name) => text.includes(name)).map((name) => `不可使用的書名或作者寫法「${name}」`),
  ];

  const generated = offlineStory
    ? { text: buildOfflineStoryDraft({ brand: brandId, material: storyMode?.material || prompt }), reminders: [] as string[], provider: "mock" as const }
    : await retry(async () => {
        const result = await callErickCOO([], brandName, input.modelProvider || await getPipelineProvider(), "expert", "maya_iris", {
          maya: facebookWritingPrompt,
          iris: irisPrompt,
        }, undefined, undefined, "facebook", undefined, undefined, undefined, undefined, selectedMovie);
        const text = result.dispatchData?.social_copy;
        if (typeof text !== "string" || !text.trim()) throw new Error("Maya 沒有回傳社群文案");
        const split = splitPostReminders(stripDashes(stripMarkdown(text)), result.dispatchData?.post_reminders);
        return { text: normalizeFacebookLayout(split.body), reminders: split.reminders, provider: result.provider || "unknown" };
      });
  const draftProvider = generated.provider;
  const rewriteProviders: string[] = [];
  const repairProviders: string[] = [];
  let draft = generated.text;
  const firstErick = checkErickRules(draft, brandId).hits;
  const postReminders = generated.reminders.map((item) => `發文前提醒（不在文章裡）：${item}`);

  if (onFirstDraft && !await onFirstDraft(draft)) {
    return {
      draft, postReminders, styleNotes: [], fixes: [], warnNotes: [], blockedReason: "",
      titleStyle: plan.titleStyle, openingStyle: plan.openingStyle, amplifier: plan.amplifier, structure: plan.structure,
      guardrailHits: checkGenreText("", { genre: "breakdown", funnel: "warm", prompt_version: PROMPT_VERSION }).guardrailHits,
      reviewPass: null, reviewFailedRuleIds: [], finalReviewPass: null, finalFailedRuleIds: [], rewriteCount: 0, finalContrastCount: 0,
      experimentJson: erickRuleMetadata(firstErick, firstErick),
      finalSeverity: "pass", minorReviewTitles: [], draftProvider: "mock", rewriteProviders: [], repairProviders: [],
      reviewHistory: [],
      storyBlueprint,
      cancelled: true,
    };
  }

  if (!offlineStory && process.env.FACEBOOK_SOCIAL_SEO_ENABLED === "true") {
    draft = await retry(async () => {
      const result = await callSeoOptimizer(draft, brandName, [], input.modelProvider || await getPipelineProvider(), "facebook");
      if (!result.optimized_content?.trim()) throw new Error("SEO 優化器沒有回傳文案");
      return stripDashes(stripMarkdown(result.optimized_content));
    });
  }
  let mechanical = applyMechanicalFixes(draft);
  draft = mechanical.text;

  // D8 在內容審稿前先檢查自己的七個步驟、字數、物件回扣與電影卡界線；最多帶著缺項重寫兩次。
  let d8FlowAudit: D8FlowAudit | undefined;
  let d8FlowAuditIssues: string[] = [];
  if (isD8 && selectedMovie && !offlineStory) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      d8FlowAudit = await auditD8Flow(draft, selectedMovie, modelProvider);
      d8FlowAuditIssues = d8FlowAudit.issues;
      if (!d8FlowAuditIssues.length || attempt >= 2) break;
      try {
        const revised = await callStoryRevisionText(buildD8FlowRepairPrompt(draft, selectedMovie, d8FlowAudit), 4000, storyRevisionProvider);
        if (!rewriteProviders.includes(revised.provider)) rewriteProviders.push(revised.provider);
        const revisedText = parseStoryRevisionContent(revised.text);
        if (!revisedText.trim() || revisedText.trim() === draft.trim()) break;
        draft = normalizeFacebookLayout(splitPostReminders(stripDashes(stripMarkdown(stripDiagramBlocks(revisedText))), []).body);
        mechanical = applyMechanicalFixes(draft);
        draft = mechanical.text;
      } catch (error) {
        d8FlowAuditIssues = [...d8FlowAuditIssues, `D8 缺項重寫失敗：${error instanceof Error ? error.message.slice(0, 160) : "未知錯誤"}`];
        break;
      }
    }
  }

  // 去 AI 味審稿放在社群長文生成與既有禁用詞／品牌紅線檢查之間。
  // 審稿模型失敗時 reviewArticle 會回原文，後面的既有品管照常執行，不能卡住流水線。
  const articleReview = offlineStory
    ? { original_text: draft, final: draft, review_changes: [], review_needs_confirm: [], review_status: "成功" as const }
    : await reviewArticle({
        brand: brandId.toUpperCase() === "ERICK" ? "Erick" : brandId.toUpperCase(),
        platform: "facebook",
        article: draft,
        movieCard: isD8 ? selectedMovie : null,
      });
  draft = articleReview.final;
  mechanical = { text: draft, fixes: mechanical.fixes };
  let blueprintAuditIssues: string[] = [];
  if (isStoryMode && storyBlueprint && !offlineStory) {
    try {
      const audit = await auditAndRepairStoryBlueprint(draft, storyBlueprint);
      draft = audit.text;
      blueprintAuditIssues = audit.issues;
      for (const provider of audit.providers) if (!repairProviders.includes(provider)) repairProviders.push(provider);
    } catch (error) {
      blueprintAuditIssues = [`故事稿招式藍圖檢查失敗：${error instanceof Error ? error.message.slice(0, 160) : "未知錯誤"}`];
    }
  }

  // 案例文本來就是寫真實個案，第一人稱見證句是對的；其他文體的人物是虛構的，不可以這樣寫
  const allowsRealClient = readGenreFromPrompt(prompt) === "case";
  // 數字對照另外檢查事實表的紅線（命定、外遇、連結、價格、照抄範例）。既有檢查照常全部套用。
  const isNumerology = plan.genre === NUMEROLOGY_GENRE_ID;
  // 新配方（數字對照、身體入口、貫徹）另外套用新規矩：純文字、不用破折號、少用卡住撐扛、不放示意聲明、不寫跨篇預告、冷流量
  const recipeCheck = recipeChecksFor(plan.genre);
  const recipeLabel = plan.genre === NUMEROLOGY_GENRE_ID ? "數字對照" : plan.genre === BODY_ENTRY_GENRE_ID ? "身體入口" : plan.genre === FOLLOW_THROUGH_GENRE_ID ? "貫徹" : "";
  const numerologyBlocks = (text: string): string[] => [
    ...(isNumerology ? checkNumerologyText(text).filter((issue) => issue.level === "block").map((issue) => issue.message) : []),
    ...(recipeCheck ? recipeCheck(text).filter((issue) => issue.level === "block").map((issue) => issue.message) : []),
  ].filter((message, i, all) => all.indexOf(message) === i);
  // 品牌名稱當主詞或出現禁用詞：帶著問題句子重寫，最多再試三次，仍不過才做機械式修正
  for (let attempt = 0; attempt < 3; attempt++) {
    const offending = brandVoiceSentences(draft, brandId);
    const badCites = citationProblems(draft);
    const hardHits = blockingIssues(checkGenreText(draft, { genre: "breakdown", funnel: "warm", prompt_version: PROMPT_VERSION }, "facebook", brandId)).map((issue) => issue.message.slice(0, 80));
    // 這兩條規則原本只寫在提示詞裡，沒有任何地方檢查，所以模型照樣違規而且一路排程出去。
    // 2026-10-29 實例：標題「走出住了十九年的大門，忍耐從來無關膽怯，看懂原因每一步才算數」
    // 三個短句黏成一串；正文「她對我說，走出大門坐上計程車的那一刻」把虛構人物說成真實個案。
    const titleIssue = hardToReadTitle(draft);
    const witness = allowsRealClient ? [] : fictionAsRealClient(draft);
    const numerologyHits = numerologyBlocks(draft);
    if (!offending.length && !hardHits.length && !badCites.length && !titleIssue && !witness.length && !numerologyHits.length) break;
    // 修改模式：只送上一版全文與問題清單，不再把整包提示詞與書籍筆記重送一次，
    // 並且跳過 Iris、改用便宜模型。重寫是照指示改句子，不是重新創作。
    const problems = [
      ...offending.map((line) => `品牌名稱當主詞：${line}`),
      ...badCites.map((item) => `引用有問題：${item}`),
      ...hardHits,
      ...(titleIssue ? [`標題不好讀：${titleIssue}`] : []),
      ...witness.map((line) => `把虛構人物寫成我親身接觸過的真實個案：${line}。改回第三人稱，不要出現她跟我說、她告訴我這類句型`),
      ...numerologyHits,
    ];
    const revised = await retry(async () => {
      const result = await callErickCOO([], brandName, input.modelProvider || await getPipelineProvider(), "expert", "maya_iris", {
        reviseMode: true,
        maya: buildRevisePrompt(draft, problems, source.citation, { allowTitle: Boolean(titleIssue) }),
        iris: "",
        }, undefined, undefined, "facebook", undefined, undefined, undefined, undefined, selectedMovie);
      const text = result.dispatchData?.social_copy;
      if (typeof text !== "string" || !text.trim()) throw new Error("Maya 沒有回傳社群文案");
      return splitPostReminders(stripDashes(stripMarkdown(stripDiagramBlocks(text))), result.dispatchData?.post_reminders).body;
    });
    mechanical = applyMechanicalFixes(revised);
    draft = mechanical.text;
  }

  // 最後一道保險：AI 三次都沒改掉的話，句首品牌名直接換成第一人稱。
  // 只動文法上一定可以換的位置，所以不會改出不通的句子，也保證排出去的稿不是品牌在說話。
  if (brandSubjectHits(draft, brandId).length) {
    const voiceFix = rewriteBrandSubject(draft, brandId);
    draft = voiceFix.text;
    mechanical = { text: draft, fixes: [...mechanical.fixes, ...voiceFix.fixes] };
  }

  // 重寫三次還是引到核可清單以外的書，就把那幾句拿掉讓文章照發。
  // 這是他 2026-11-03 的決定：自動拿掉引用，不要為了一句出處把整篇擋成待人工處理。
  // 母稿清乾淨，官網、IG、Threads 才不會跟著把那本書帶出去。
  const approvedTitles = isStoryMode ? [] : await loadApprovedCitationTitles();
  const stripped = stripUnapprovedCitations(draft, approvedTitles, isD8 && selectedMovie ? [selectedMovie.title] : []);
  if (stripped.removed.length) {
    draft = stripped.text;
    mechanical = {
      text: draft,
      fixes: [...mechanical.fixes, `移除不在知識庫的引用：${stripped.removed.map((title) => `《${title}》`).join("、")}`],
    };
  }

  const reviewSource = buildGenerateReviewSource(prompt, isD8, selectedMovie);
  const hardCheck = (text: string): string[] => {
    const comparisonSentences = findComparisonPhraseSentences(text);
    const comparisonCount = comparisonSentences.length;
    const unsupportedFacts = filterStoryFictionFacts(findUnsupportedFactStatements(text, reviewSource), isStoryMode);
    const genreBlocks = blockingIssues(checkGenreText(text, { genre: "breakdown", funnel: "warm", prompt_version: PROMPT_VERSION }, "facebook", brandId)).map((issue) => issue.message);
    const gateBlocks = gateBlockers(runQualityGate(text, { platform: "facebook" }, brandId)).map((issue) => issue.code.startsWith("erick_rule:") ? issue.code : `既有品管：${issue.message}`);
    const titleComparison = findComparisonPhraseSentences(firstLine(text)).length > 0;
    return [
      ...(comparisonCount > 1 ? [`${THREADS_COMPARISON_RULE} 實際計數：${comparisonCount} 次，上限 1。請只保留一句，其餘改寫成直述句：${comparisonSentences.map((sentence, index) => `\n${index + 1}. ${sentence}`).join("")}`] : []),
      ...(titleComparison ? ["標題不可以用先否定再肯定的句型"] : []),
      ...unsupportedFacts.map((sentence) => `F1 程式事實檢查：題目沒有提供這項數字或統計，需刪除或改成讀者處境。原句：「${sentence}」`),
      ...genreBlocks,
      ...gateBlocks,
      ...erickRewriteReasons(checkErickRules(text, brandId).hits),
      ...numerologyBlocks(text),
      ...citationProblems(text),
      ...(text.match(/【需補[^】]*】/g) ? ["正文仍含未補的標記，需補上依據或刪除。"] : []),
      ...storyHardIssues(text, isStoryMode),
      ...blueprintAuditIssues,
      ...d8FlowAuditIssues,
    ].filter((issue, index, all) => all.indexOf(issue) === index);
  };
  const reviewResult = offlineStory ? {
    post: draft,
    initialReview: { pass: true, failedRuleIds: [], fix: "" },
    finalReview: { pass: true, failedRuleIds: [], fix: "" },
    reviewPass: true,
    reviewFailedRuleIds: [] as string[],
    finalReviewPass: true,
    finalFailedRuleIds: [] as string[],
    finalHardIssues: hardCheck(draft),
    rewriteCount: 0,
    reviewHistory: [],
  } : await reviewWithRewrites({
    post: draft,
    maxRewrites: 2,
    hardCheck,
    review: async (text, hardIssues) => {
      try {
        const reviewPrompt = buildFacebookContentReviewPrompt({
          brand: brandId, brandName, source: reviewSource, post: text,
          contrastCount: countComparisonPhrases(text), hardIssues,
        }) + (isD8 && selectedMovie ? `\n\n【D8 審稿限制】允許一位虛構的日常人物，有名字、有一件具體的事；不能寫成真實客戶，不得加入成效或統計數字。不要寫「我看過很多人」「我常看到的情況是」或其他群體泛稱。\n【選定電影資料卡】\n${movieCardDirective(selectedMovie)}\n這些是查證過的來源，不要刪、不要標需查證，也不要補卡片以外的情節。` : "");
        const reviewText = isStoryMode
          ? (await callStoryRevisionText(reviewPrompt, 1200, storyRevisionProvider)).text
          : await callConfiguredTextModelOnce(reviewPrompt, input.modelProvider || await getPipelineProvider());
        return validateA3Evidence(validateFactReviewEvidence(parseContentReview(reviewText, "facebook"), text, reviewSource), reviewSource, "facebook");
      } catch (error) {
        const reason = error instanceof Error ? error.message.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gu, "[已遮蔽]").replace(/AIzaSy[A-Za-z0-9_-]{8,}/gu, "[已遮蔽]").slice(0, 180) : "未知錯誤";
        return parseContentReview(JSON.stringify({ pass: false, failedRuleIds: [], review_error: reason, fix: `審稿模型呼叫失敗，需人工檢查：${reason}` }), "facebook");
      }
    },
    rewrite: async ({ post, review, hardIssues, mode }) => {
      // 故事稿若已寫出年份／地名／店名等疑似捏造事件，必須留下 F1 事實阻擋，不能靠重寫把問題洗掉。
      if (isStoryMode && storyHardIssues(post, true).some((issue) => issue.includes("疑似真實事件"))) return post;
      const rewriteReview = mode === "format"
        ? { pass: false, failedRuleIds: review.failedRuleIds, fix: "只修正後列出的確定性檢查問題；不得增添事實或對比句。" }
        : review;
      const rewritePrompt = buildContentRewritePrompt({ platform: "facebook", basePrompt: facebookWritingPrompt, post, review: rewriteReview, hardIssues, d8MovieCardText: isD8 && selectedMovie ? movieCardDirective(selectedMovie) : undefined }) + (isD8 && selectedMovie ? `\n\n【選定電影資料卡】\n${movieCardDirective(selectedMovie)}\n這些是查證過的來源，不要刪、不要標需查證，也不要補卡片以外的情節。` : "");
      try {
        return await retry(async () => {
          let revisedText = "";
          let revisedReminders: unknown;
          if (isStoryMode) {
            const revised = await callStoryRevisionText(rewritePrompt, 4000, storyRevisionProvider);
            if (!rewriteProviders.includes(revised.provider)) rewriteProviders.push(revised.provider);
            revisedText = parseStoryRevisionContent(revised.text);
          } else {
            const revised = await callErickCOO([], brandName, input.modelProvider || await getPipelineProvider(), "expert", "maya_iris", {
              reviseMode: true, maya: rewritePrompt, iris: "",
            }, undefined, undefined, "facebook");
            revisedText = String(revised.dispatchData?.social_copy || "");
            revisedReminders = revised.dispatchData?.post_reminders;
          }
          if (typeof revisedText !== "string" || !revisedText.trim()) throw new Error("Maya 沒有回傳內容審稿重寫稿");
          return normalizeFacebookLayout(splitPostReminders(stripDashes(stripMarkdown(stripDiagramBlocks(revisedText))), revisedReminders).body);
        });
      } catch {
        return post;
      }
    },
  });
  draft = reviewResult.post;
  let sentenceRepair: NonNullable<GenerateResult["sentenceRepair"]> = {
    repairs: 0,
    comparison: 0,
    title: 0,
    opener: 0,
    abstract: 0,
    providers: [],
    skipped: 0,
    notes: [],
    semanticFailures: [],
    beforeComparisonCount: countComparisonPhrases(draft),
    afterComparisonCount: countComparisonPhrases(draft),
    passed: reviewResult.finalHardIssues.length === 0,
    finalHardIssues: [...reviewResult.finalHardIssues],
  };
  const sentenceRepairIssues = [...reviewResult.finalHardIssues, ...storyAbstractWordIssues(draft)];
  if (hasSentenceRepairCandidates(sentenceRepairIssues)) {
    const beforeComparisonCount = sentenceRepair.beforeComparisonCount;
    let total: Pick<SentenceRepairSummary, "repairs" | "comparison" | "title" | "opener" | "abstract" | "providers" | "skipped" | "notes" | "semanticFailures"> = { repairs: 0, comparison: 0, title: 0, opener: 0, abstract: 0, providers: [], skipped: 0, notes: [], semanticFailures: [] };
    let passed = false;
    for (let round = 0; round < 3; round += 1) {
      const currentIssues = hardCheck(draft);
      if (!currentIssues.length) {
        passed = true;
        break;
      }
      if (!hasSentenceRepairCandidates(currentIssues)) break;
      const result = await repairNamedSentences(draft, sentenceRepairTargets(draft, brandId), {
        brandName,
        ...(isStoryMode ? {
          model: async (input) => {
            const response = await callStoryRevisionText(input.prompt, 1200, storyRevisionProvider);
            if (!repairProviders.includes(response.provider)) repairProviders.push(response.provider);
            const parsed = parseJsonObject(response.text);
            return {
              replacement: String(parsed?.replacement || parsed?.social_copy || response.text),
              provider: response.provider,
            };
          },
        } : {}),
        ...((isStoryMode || isD8) ? { semanticCheck: checkStorySentenceSemantics } : {}),
        ...(isD8 ? { d8: true } : {}),
      });
      draft = result.text;
      total = {
        repairs: total.repairs + result.repairs,
        comparison: total.comparison + result.comparison,
        title: total.title + result.title,
        opener: total.opener + result.opener,
        abstract: total.abstract + result.abstract,
        providers: [...new Set([...total.providers, ...result.providers])],
        skipped: total.skipped + result.skipped,
        notes: [...total.notes, ...result.notes],
        semanticFailures: [...total.semanticFailures, ...result.semanticFailures],
      };
      if (!result.repairs && !result.skipped) break;
    }
    const afterComparisonCount = countComparisonPhrases(draft);
    const finalSentenceIssues = hardCheck(draft);
    if (total.semanticFailures.length) finalSentenceIssues.push(`故事稿逐句修正語意或通順檢查失敗：${total.semanticFailures.join("；")}`);
    passed = finalSentenceIssues.length === 0;
    reviewResult.finalHardIssues = finalSentenceIssues;
    sentenceRepair = { ...total, beforeComparisonCount, afterComparisonCount, passed, finalHardIssues: finalSentenceIssues };
  }
  if (isD8 && selectedMovie && !offlineStory) {
    d8FlowAudit = await auditD8Flow(draft, selectedMovie, modelProvider);
    d8FlowAuditIssues = d8FlowAudit.issues;
    reviewResult.finalHardIssues = [...new Set([...reviewResult.finalHardIssues, ...d8FlowAuditIssues])];
  }
  draft = isD8 ? appendD8Disclaimer(draft) : removeFinalD8Disclaimer(draft);
  const finalContrastCount = countComparisonPhrases(draft);
  const finalErick = checkErickRules(draft, brandId).hits;
  const erickNotes = erickMinorTitles(finalErick);
  const storyMinorIssues = isStoryMode ? storyAbstractWordIssues(draft) : [];
  const finalSeverity = classifyFinalReviewSeverity({
    reviewPass: reviewResult.finalReviewPass,
    failedRuleIds: reviewResult.finalFailedRuleIds,
    hardIssues: reviewResult.finalHardIssues,
    comparisonCount: finalContrastCount,
    hasMinorIssues: erickNotes.length > 0 || storyMinorIssues.length > 0,
  });
  const modelMinorTitles = finalSeverity === "minor" ? minorReviewRuleTitles(reviewResult.finalFailedRuleIds) : [];
  const minorReviewTitles = [...modelMinorTitles, ...erickNotes];

  const meta = { genre: "breakdown" as const, funnel: "warm" as const, prompt_version: PROMPT_VERSION };
  const issues = checkGenreText(draft, meta, "facebook", brandId);
  const blocks = blockingIssues(issues);
  const gateIssues = runQualityGate(draft, { platform: "facebook" }, brandId);
  const gateBlocks = gateBlockers(gateIssues);

  const finalTitle = detectTitleStyle(firstLine(draft));
  const finalOpening = detectOpeningStyle(firstParagraph(draft));
  const styleNotes = [
    finalTitle && finalTitle !== plan.titleStyle ? `本篇指定標題型「${TITLE_STYLES[plan.titleStyle].name}」，實際寫出來比較像「${TITLE_STYLES[finalTitle].name}」。` : "",
    repeatedStyleWarning(finalTitle, history.titles),
    readOpeningStyleFromPrompt(prompt) && finalOpening && finalOpening !== plan.openingStyle ? `本篇指定開場型「${OPENING_STYLES[plan.openingStyle].name}」，實際寫出來比較像「${OPENING_STYLES[finalOpening].name}」。` : "",
    FLOW_STRUCTURES[plan.structure] ? `本篇流量結構：${plan.structure} ${FLOW_STRUCTURES[plan.structure].name}，可到「對照檢視」看每一步有沒有做到。` : "",
    repeatedOpeningWarning(finalOpening, history.openings),
    bannedOpeningWarning(firstParagraph(draft)),
    isD8 && selectedMovie ? moviePlotRatioWarning(draft, selectedMovie) : "",
    subheadWarning(draft, "facebook"),
    vagueResearchClaim(draft) ? `出現沒有指名出處的說法「${vagueResearchClaim(draft)}」，確認是不是要改成具體來源或拿掉。` : "",
    source.citation
      ? draft.includes(`《${source.citation.title}》`)
        ? `本篇已引用《${source.citation.title}》，${source.citation.author}`
        : `本篇取到出處《${source.citation.title}》，${source.citation.author}，但正文沒有用到它`
      : offerCitation ? `本篇沒有取到知識庫出處，已禁止引用。原因：${source.reason || "未記錄"}` : "",
    ...(isStoryMode && storyBlueprint ? [`故事稿招式藍圖：${JSON.stringify(storyBlueprint)}`, ...(blueprintResult?.fallback ? ["故事稿招式藍圖模型失敗，已用保守備援，需人工確認"] : [])] : []),
  ].filter(Boolean);
  const finalReviewSummary = finalSeverity === "pass"
    ? "最終稿內容審稿：通過。"
    : finalSeverity === "major"
    ? "最終稿內容審稿：需人工看（" + (reviewResult.finalFailedRuleIds.join("、") || "嚴重硬性檢查未過") + "；" + (reviewResult.finalReview.fix || reviewResult.finalHardIssues.join("；")) + "）"
    : "最終稿內容審稿：有輕微項目可再改。";
  const reviewAuditNotes = [
    `內容審稿初審：${reviewResult.reviewPass ? "通過" : `未通過（${reviewResult.reviewFailedRuleIds.join("、") || "無有效審稿結果"}）`}`,
    finalReviewSummary,
    ...(modelMinorTitles.length ? ["可再改：" + modelMinorTitles.join("、")] : []),
    "final_severity：" + finalSeverity,
    `最終稿對比句計數：${finalContrastCount}（上限 1）`,
    `內容審稿重寫次數：${reviewResult.rewriteCount}`,
  ];
  if (sentenceRepair?.repairs) {
    styleNotes.push(`逐句修正：${sentenceRepair.repairs} 句（對比 ${sentenceRepair.comparison}、標題 ${sentenceRepair.title}、段首 ${sentenceRepair.opener}），模型 ${sentenceRepair.providers.join("/") || "unknown"}`);
  }
  if (isStoryMode) styleNotes.push(`故事稿模型：初稿 ${draftProvider}；重寫 ${rewriteProviders.join("/") || "無"}；修句 ${repairProviders.join("/") || "無"}`);
  if (sentenceRepair?.notes.length) styleNotes.push(...sentenceRepair.notes.map((note) => `逐句修正備註：${note}`));
  if (storyMinorIssues.length) styleNotes.push(...storyMinorIssues);
  if (blueprintAuditIssues.length) styleNotes.push(...blueprintAuditIssues);
  if (d8FlowAudit) {
    styleNotes.push(`D8 七項檢查：${d8FlowAudit.issues.length ? `未通過 ${d8FlowAudit.issues.join("；")}` : "通過"}｜模型 ${d8FlowAudit.provider}｜分數 ${d8FlowAudit.score}`);
  }
  styleNotes.push(...reviewAuditNotes);

  const leftover = draft.match(/【需補[^】]*】/g);
  // 引用沒查證過就不發。這是硬規則：寧可這一篇不出去，也不要掛一本沒讀過的書。
  const uncited = citationProblems(draft);
  const qualityBlockedReason = leftover?.length
    ? `文案含未補的標記 ${[...new Set(leftover)].join("、")}，請補上依據或刪除後再發`
    : uncited.length
    ? `引用有問題：${uncited.join("、")}。引經據典只能用知識庫裡的書，書名與作者一律用中文，請重新生成`
    : [...blocks.map((issue) => issue.message), ...gateBlocks.map((issue) => `品管：${issue.message}`), ...numerologyBlocks(draft).map((message) => `${recipeLabel}：${message}`)].join("；");
  const blockedReason = [
    qualityBlockedReason,
    ...(finalSeverity === "major" ? reviewResult.finalHardIssues : []),
    ...(finalSeverity === "major" ? [finalReviewSummary] : []),
  ].filter(Boolean).join("；");
  if (isNumerology) {
    styleNotes.unshift("本篇文體：數字對照（骨子來自事實表，不用每週調研的選題）");
    // 記下這篇用了事實表哪一項：下一篇輪替（避開最近 9 篇）與成效追蹤都讀這一行
    const factItem = findFactItem(String(prompt).match(/事實表「([^」]+)」/)?.[1] || "");
    if (factItem) styleNotes.unshift(numerologyNote(factItem));
    styleNotes.push(...checkNumerologyText(draft).filter((issue) => issue.level === "warn").map((issue) => `數字對照提醒：${issue.message}`));
  }
  if (plan.genre === BODY_ENTRY_GENRE_ID) {
    const seed = findBodyEntrySeed(String(prompt).match(/【本篇部位】\s*([^\n]+)/)?.[1] || "");
    const layer = String(prompt).match(/【本篇層次】\s*([^：:\n]+)/)?.[1]?.trim();
    styleNotes.unshift(`${BODY_ENTRY_NOTE_PREFIX}${seed?.id || "未記錄"} ${seed?.part || ""}｜${layer || "未記錄"}`);
    if (/我/.test(draft.split("\n").slice(0, 4).join(""))) postReminders.push("發文前提醒（不在文章裡）：本篇用第一人稱寫日常身體感受，請確認符合你的實際經驗，不符合就改成「有個朋友」或「你」。");
  }
  if (plan.genre === FOLLOW_THROUGH_GENRE_ID) styleNotes.unshift(`${FOLLOW_THROUGH_NOTE_PREFIX}${String(prompt).match(/【本篇場面】\s*([^\n]+)/)?.[1]?.trim() || "未記錄"}`);
  if (recipeCheck) styleNotes.push(...recipeCheck(draft).filter((issue) => issue.level === "warn").map((issue) => `${recipeLabel}提醒：${issue.message}`));
  styleNotes.push(`本篇組別：${readRecipeGroup(prompt)}`);

  return {
    draft, postReminders, styleNotes,
    fixes: [
      ...mechanical.fixes,
      ...(articleReview.review_status === "失敗" ? ["去 AI 味審稿失敗，已保留原文並繼續既有品管。"] : []),
    ],
    warnNotes: [...issues.filter((issue) => issue.level === "warn").map((issue) => issue.message), ...gateWarnings(gateIssues).map((issue) => issue.message), ...reviewAuditNotes],
    blockedReason, titleStyle: plan.titleStyle, openingStyle: plan.openingStyle, amplifier: plan.amplifier, structure: plan.structure,
    guardrailHits: issues.guardrailHits,
    reviewPass: reviewResult.reviewPass,
    reviewFailedRuleIds: reviewResult.reviewFailedRuleIds,
    finalReviewPass: reviewResult.finalReviewPass,
    finalFailedRuleIds: reviewResult.finalFailedRuleIds,
    experimentJson: {
      ...erickRuleMetadata(firstErick, finalErick),
      flow_structure_meta: FLOW_STRUCTURES[plan.structure]
        ? { id: plan.structure, name: FLOW_STRUCTURES[plan.structure].name, family: FLOW_STRUCTURES[plan.structure].family, prompt_version: "flow-v2" }
        : null,
      ...(isD8 && selectedMovie ? { movie_card_id: selectedMovie.id, movie_card_title: selectedMovie.title } : {}),
      ...(isD8 && d8FlowAudit ? { d8_flow_check: d8FlowAudit } : {}),
    },
    finalSeverity,
    minorReviewTitles,
    rewriteCount: reviewResult.rewriteCount,
    finalContrastCount,
    draftProvider,
    rewriteProviders,
    repairProviders,
    sentenceRepair,
    reviewHistory: reviewResult.reviewHistory,
    articleReview,
    storyBlueprint,
    d8FlowCheck: d8FlowAudit,
  };
}

export interface RewriteExamplesInput {
  brandId: string;
  /** 上一版全文，通常是排程列裡那一份 */
  draft: string;
  /** 艾瑞克寫的說明，例如哪一段看不懂。可留空 */
  note?: string;
  /**
   * true 代表標題也可以重寫。
   * 預設鎖住標題，因為「主題方向不變」通常就是指標題不要動；
   * 但看不懂的那一行有時候就是標題本身，那時候要能解鎖。
   */
  allowTitle?: boolean;
  retry: <T>(run: () => Promise<T>) => Promise<T>;
}

export interface RewriteExamplesResult {
  draft: string;
  notes: string[];
  fixes: string[];
  warnNotes: string[];
  /** 不是空字串就代表這一版不能用，呼叫端要保留舊稿 */
  blockedReason: string;
  /** 真的有換掉內容才是 true。模型原文回傳時為 false */
  changed: boolean;
  /** 標題有沒有換掉 */
  titleChanged: boolean;
}

/**
 * 換例子重寫：題目、論點、結構、小標與結尾都不動，只換故事與舉例。
 *
 * 跟 generateFacebookDraft 的差別：那支是從題目重新創作，會換掉論點；這支是修改模式，
 * 只送上一版全文與「只能動哪裡」，所以題目方向保得住，輸入量也小很多。
 *
 * 引用的處理：不重新去知識庫挑書。上一版引的那一本在生成時已經對知識庫查證過，
 * 所以重寫後只准保留那一本或完全不引用，不給模型換書或新增引用的空間。
 */
export async function rewriteExamples(input: RewriteExamplesInput): Promise<RewriteExamplesResult> {
  const { brandId, note, allowTitle, retry } = input;
  const before = String(input.draft || "");
  if (!before.trim()) return { draft: before, notes: [], fixes: [], warnNotes: [], blockedReason: "沒有可以重寫的內容", changed: false, titleChanged: false };
  const brandName = brandNameOf(brandId);
  const preserveD8Disclaimer = isExactFinalD8Disclaimer(before);
  const sourceDraft = preserveD8Disclaimer ? removeFinalD8Disclaimer(before) : before;
  // D8 的電影片名會用《》呈現，但不是書籍引用；主稿只放行選定電影，其他《》仍照既有規則檢查。
  const movieAllowedTitles = preserveD8Disclaimer
    ? MOVIE_CARDS.filter((card) => before.includes(`《${card.title}》`)).map((card) => card.title)
    : [];
  const keep = allowedCitationFromTitles(citedBookTitles(before).filter((title) => !movieAllowedTitles.includes(title)));
  const keepTitle = keep?.title || null;

  let draft = sourceDraft;
  let fixes: string[] = [];
  let problems: string[] = [];
  const notes: string[] = [];

  for (let attempt = 0; attempt < 3; attempt++) {
    const revised = await retry(async () => {
      // 修改模式：跳過 Iris、改用便宜模型。這是照指示換段落，不是重新創作。
      const result = await callErickCOO([], brandName, await getPipelineProvider(), "expert", "maya_iris", {
        reviseMode: true,
        maya: buildExampleRewritePrompt({ draft: attempt === 0 ? sourceDraft : draft, keepCitationTitle: keepTitle, note, problems, allowTitle }),
        iris: "",
      }, undefined, undefined, "facebook");
      const text = result.dispatchData?.social_copy;
      if (typeof text !== "string" || !text.trim()) throw new Error("Maya 沒有回傳社群文案");
      return splitPostReminders(stripDashes(stripMarkdown(stripDiagramBlocks(text))), result.dispatchData?.post_reminders).body;
    });
    const mechanical = applyMechanicalFixes(revised);
    draft = mechanical.text;
    fixes = mechanical.fixes;

    const offending = brandVoiceSentences(draft, brandId);
    const badCites = unverifiedCitations(draft, keep, movieAllowedTitles);
    const hardHits = blockingIssues(checkGenreText(draft, { genre: "breakdown", funnel: "warm", prompt_version: PROMPT_VERSION }, "facebook", brandId)).map((issue) => issue.message.slice(0, 80));
    problems = [
      ...offending.map((line) => `品牌名稱當主詞：${line}`),
      ...erickRewriteReasons(checkErickRules(draft, brandId).hits),
      ...badCites.map((title) => `引用了不該出現的《${title}》`),
      ...(keepTitle && !draft.includes(`《${keepTitle}》`) ? [`原本引用的《${keepTitle}》被拿掉了，要保留原樣`] : []),
      ...hardHits,
    ];
    if (!problems.length) break;
  }

  // 最後一道保險：句首品牌名直接換成第一人稱，跟主稿生成走同一條路。
  if (brandSubjectHits(draft, brandId).length) {
    const voiceFix = rewriteBrandSubject(draft, brandId);
    draft = voiceFix.text;
    fixes = [...fixes, ...voiceFix.fixes];
  }

  draft = preserveD8Disclaimer ? appendD8Disclaimer(draft) : removeFinalD8Disclaimer(draft);
  const titleChanged = firstLine(draft) !== firstLine(before);
  if (titleChanged && !allowTitle) {
    notes.push("標題被改掉了，已自動換回上一版標題。要連標題一起換，請勾選「標題也要重寫」。");
    draft = `${firstLine(before)}\n${draft.split("\n").slice(1).join("\n")}`;
  }
  const issues = checkGenreText(draft, { genre: "breakdown", funnel: "warm", prompt_version: PROMPT_VERSION }, "facebook", brandId);
  const gateIssues = runQualityGate(draft, { platform: "facebook" }, brandId);
  const uncited = unverifiedCitations(draft, keep, movieAllowedTitles);
  const leftover = draft.match(/【需補[^】]*】/g);

  const blockedReason = leftover?.length
    ? `重寫後含未補的標記 ${[...new Set(leftover)].join("、")}，已保留舊稿`
    : uncited.length
    ? `重寫後引用有問題：${uncited.join("、")}。已保留舊稿`
    : [...blockingIssues(issues).map((issue) => issue.message), ...gateBlockers(gateIssues).map((issue) => `品管：${issue.message}`)].join("；");

  if (allowTitle) {
    notes.push(titleChanged ? `標題已換成「${firstLine(draft)}」` : "標題沒有換，模型認為原標題可以留。");
    const titleIssue = hardToReadTitle(draft);
    if (titleIssue) notes.push(`新標題還有問題：${titleIssue}`);
  }
  if (keepTitle) notes.push(`原本引用的《${keepTitle}》已確認保留。`);
  if (problems.length) notes.push(`重寫三次後仍有要注意的地方：${problems.slice(0, 3).join("；")}`);

  return {
    draft, notes, fixes,
    warnNotes: [...issues.filter((issue) => issue.level === "warn").map((issue) => issue.message), ...gateWarnings(gateIssues).map((issue) => issue.message)],
    blockedReason,
    changed: draft.trim() !== before.trim(),
    titleChanged: firstLine(draft) !== firstLine(before),
  };
}
