import { MOVIE_CARDS_BY_BRAND, type MovieCard } from "./movie-cards";

export const MOVIE_RECOMMEND_LIMIT = 3;

export interface MovieRecommendation {
  movie: MovieCard;
  reason: string;
  recentlyUsed: boolean;
}

export interface MovieRecommendationUsage {
  provider: "openai" | "keyword";
  model?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedCostUsd?: number | null;
}

export interface MovieRecommendationResult {
  recommendations: MovieRecommendation[];
  provider: "openai" | "keyword";
  fallback: boolean;
  fallbackReason?: string;
  usage?: MovieRecommendationUsage;
}

function cardsForBrand(brand: string): MovieCard[] {
  return [...(MOVIE_CARDS_BY_BRAND[brand.toLowerCase() as keyof typeof MOVIE_CARDS_BY_BRAND] || [])];
}

function orderedRecent(items: MovieRecommendation[], recentIds: readonly string[]): MovieRecommendation[] {
  const recent = new Set(recentIds.map((id) => String(id).trim().toUpperCase()).filter(Boolean));
  return items
    .map((item, index) => ({ item, index, recent: recent.has(item.movie.id) }))
    .sort((a, b) => Number(a.recent) - Number(b.recent) || a.index - b.index)
    .map((entry) => ({ ...entry.item, recentlyUsed: entry.recent }));
}

function keywordScore(movie: MovieCard, topic: string): number {
  const haystack = `${movie.title} ${movie.suitableTopics} ${movie.characterAction} ${movie.correspondence}`;
  return String(topic || "")
    .split(/[，,。！？、\s]+/u)
    .filter((word) => word.length >= 2)
    .reduce((score, word) => score + (haystack.includes(word) ? 2 : 0), 0);
}

function orderedCandidates(brand: string, topic: string, recentIds: readonly string[]): MovieCard[] {
  const recent = new Set(recentIds.map((id) => String(id).trim().toUpperCase()).filter(Boolean));
  return cardsForBrand(brand)
    .map((movie, index) => ({ movie, index, score: keywordScore(movie, topic), recent: recent.has(movie.id) }))
    .sort((a, b) => Number(a.recent) - Number(b.recent) || b.score - a.score || a.index - b.index)
    .map((entry) => entry.movie);
}

/** 模型失敗時的安全保底，只把最近用過的電影排到後面。 */
export function fallbackMovieRecommendations(input: { brand: string; topic: string; recentIds?: readonly string[] }): MovieRecommendation[] {
  const recentIds = input.recentIds || [];
  return orderedCandidates(input.brand, input.topic, recentIds).slice(0, MOVIE_RECOMMEND_LIMIT).map((movie) => {
    const keyword = movie.suitableTopics.split("、").find((word) => String(input.topic || "").includes(word));
    return {
      movie,
      recentlyUsed: recentIds.some((id) => String(id).toUpperCase() === movie.id),
      reason: keyword ? `適合題目中的「${keyword}」` : `角色做的事能對應「${movie.characterAction}」`,
    };
  });
}

export function buildMovieRecommendationPrompt(input: { brand: string; topic: string; recentIds?: readonly string[] }): string {
  const cards = cardsForBrand(input.brand).map((movie) => ({ id: movie.id, title: movie.title, topics: movie.suitableTopics, action: movie.characterAction, correspondence: movie.correspondence }));
  return [
    "你是電影呼應文章的選片助手。只從候選清單選 3 部，依照題目關聯度排序。每部用繁體中文寫一句具體推薦原因，不要編造電影情節。",
    '只回傳 JSON：{"recommendations":[{"id":"IO1","reason":"一句原因"}]}',
    `品牌：${input.brand}\n題目：${input.topic}`,
    `最近用過的 id（只能排最後，不可因此刪掉）：${JSON.stringify(input.recentIds || [])}`,
    `候選清單：${JSON.stringify(cards)}`,
  ].join("\n\n");
}

function extractJson(raw: string): unknown | null {
  const text = String(raw || "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

export function parseMovieRecommendationResponse(raw: string, input: { brand: string; topic: string; recentIds?: readonly string[] }): MovieRecommendation[] {
  const parsed = extractJson(raw);
  const rows = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { recommendations?: unknown }).recommendations : null;
  if (!Array.isArray(rows)) throw new Error("推薦模型回覆格式錯誤");
  const cards = new Map(cardsForBrand(input.brand).map((movie) => [movie.id, movie]));
  const selected: MovieRecommendation[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const value = row as Record<string, unknown>;
    const movie = cards.get(String(value.id || "").trim().toUpperCase());
    const reason = String(value.reason || "").trim();
    if (!movie || !reason || selected.some((item) => item.movie.id === movie.id)) continue;
    selected.push({ movie, reason, recentlyUsed: false });
  }
  if (selected.length < MOVIE_RECOMMEND_LIMIT) throw new Error("推薦模型沒有選出三部適用電影");
  return orderedRecent(selected.slice(0, MOVIE_RECOMMEND_LIMIT), input.recentIds || []);
}

async function callOpenAIRecommendation(prompt: string): Promise<{ text: string; usage: MovieRecommendationUsage }> {
  const apiKey = process.env.OPENAI_API_KEY || process.env.NEXT_PUBLIC_OPENAI_API_KEY || "";
  if (!apiKey) throw new Error("未設定 OpenAI 金鑰");
  const model = process.env.OPENAI_MODEL || "gpt-5.4-mini";
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "system", content: "你只輸出合法 JSON。" }, { role: "user", content: prompt }], response_format: { type: "json_object" }, max_completion_tokens: 500 }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}`);
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const text = payload.choices?.[0]?.message?.content || "";
  if (!text) throw new Error("推薦模型沒有回覆");
  const inputTokens = Number.isFinite(payload.usage?.prompt_tokens) ? Number(payload.usage?.prompt_tokens) : null;
  const outputTokens = Number.isFinite(payload.usage?.completion_tokens) ? Number(payload.usage?.completion_tokens) : null;
  return { text, usage: { provider: "openai", model, inputTokens, outputTokens, estimatedCostUsd: inputTokens !== null && outputTokens !== null ? Number(((inputTokens * 0.75 + outputTokens * 4.5) / 1_000_000).toFixed(8)) : null } };
}

export async function recommendMovies(input: { brand: string; topic: string; recentIds?: readonly string[]; modelCall?: (prompt: string) => Promise<{ text: string; usage: MovieRecommendationUsage }> }): Promise<MovieRecommendationResult> {
  const fallback = () => ({ recommendations: fallbackMovieRecommendations(input), provider: "keyword" as const, fallback: true, fallbackReason: "這次沒有依題目挑，請自己選" });
  try {
    const response = await (input.modelCall || callOpenAIRecommendation)(buildMovieRecommendationPrompt(input));
    return { recommendations: parseMovieRecommendationResponse(response.text, input), provider: "openai", fallback: false, usage: response.usage };
  } catch {
    const result = fallback();
    return { ...result, fallbackReason: `${result.fallbackReason}（推薦服務暫時不可用）` };
  }
}

export function findRecommendedMovie(value: string, brand: string): MovieCard | null {
  const normalized = String(value || "").trim().toUpperCase();
  return cardsForBrand(brand).find((movie) => movie.id.toUpperCase() === normalized || movie.title === value) || null;
}
