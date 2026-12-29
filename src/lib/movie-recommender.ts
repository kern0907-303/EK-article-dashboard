import { getAIConfig } from "@/lib/ai-provider";
import { callConfiguredTextModelWithUsage, type TextModelCallUsage, MeteredTextModelError } from "@/lib/ai-text";
import { movieCardsForBrand, MOVIE_CARD_BY_ID, type MovieCard } from "@/data/skills/movie-cards";

export const USD_TO_TWD = 32;
export const MOVIE_RECOMMEND_LIMIT = 3;

export interface MovieRecommendation {
  movie: MovieCard;
  reason: string;
  recentlyUsed: boolean;
}

export interface MovieRecommendationResult {
  recommendations: MovieRecommendation[];
  provider: string;
  calls: TextModelCallUsage[];
  estimatedCostUsd: number;
  estimatedCostTwd: number;
  fallback: boolean;
}

function keywordScore(movie: MovieCard, topic: string): number {
  const haystack = `${movie.title} ${movie.suitableTopics} ${movie.characterAction} ${movie.correspondence}`;
  const words = String(topic || "").split(/[，,。！？、\s]+/u).filter((word) => word.length >= 2);
  return words.reduce((score, word) => score + (haystack.includes(word) ? 2 : 0), 0);
}

function orderedCandidates(brand: string, topic: string, recentIds: readonly string[], skipRecent: boolean): MovieCard[] {
  const recent = new Set(recentIds.map((id) => String(id).trim().toUpperCase()).filter(Boolean));
  const cards = [...movieCardsForBrand(brand)];
  const ranked = cards.map((movie, index) => ({ movie, index, score: keywordScore(movie, topic), recent: recent.has(movie.id) }))
    .sort((a, b) => Number(a.recent) - Number(b.recent) || b.score - a.score || a.index - b.index);
  return (skipRecent ? ranked.filter((item) => !item.recent) : ranked).map((item) => item.movie);
}

export function fallbackMovieRecommendations(input: { brand: string; topic: string; recentIds?: readonly string[]; skipRecent?: boolean }): MovieRecommendation[] {
  const recent = new Set((input.recentIds || []).map((id) => String(id).toUpperCase()));
  const candidates = orderedCandidates(input.brand, input.topic, input.recentIds || [], Boolean(input.skipRecent));
  const chosen = candidates.slice(0, MOVIE_RECOMMEND_LIMIT);
  return chosen.map((movie) => ({
    movie,
    recentlyUsed: recent.has(movie.id),
    reason: movie.suitableTopics.split("、").find((word) => String(input.topic || "").includes(word))
      ? `適合題目中的「${movie.suitableTopics.split("、").find((word) => String(input.topic || "").includes(word))}」`
      : `角色做的事能對應「${movie.characterAction}」`,
  }));
}

function parseModelIds(text: string): Array<{ id: string; reason: string }> {
  const raw = String(text || "").trim();
  const first = raw.indexOf("[");
  const last = raw.lastIndexOf("]");
  if (first < 0 || last <= first) return [];
  try {
    const parsed = JSON.parse(raw.slice(first, last + 1));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ({ id: String(item?.id || "").trim().toUpperCase(), reason: String(item?.reason || "").trim() }))
      .filter((item) => item.id && item.reason).slice(0, MOVIE_RECOMMEND_LIMIT);
  } catch { return []; }
}

export async function recommendMovies(input: {
  brand: string;
  topic: string;
  recentIds?: readonly string[];
  skipRecent?: boolean;
  callModel?: (prompt: string) => Promise<{ text: string; calls: TextModelCallUsage[] }>;
}): Promise<MovieRecommendationResult> {
  const fallback = () => {
    const recommendations = fallbackMovieRecommendations(input);
    return { recommendations, provider: "keyword", calls: [], estimatedCostUsd: 0, estimatedCostTwd: 0, fallback: true };
  };
  const config = getAIConfig();
  if (!config.apiKey && !input.callModel) return fallback();
  const candidates = orderedCandidates(input.brand, input.topic, input.recentIds || [], Boolean(input.skipRecent));
  if (!candidates.length) return fallback();
  const shortCards = candidates.map((movie) => ({ id: movie.id, title: movie.title, suitableTopics: movie.suitableTopics, characterAction: movie.characterAction }));
  const prompt = [
    "你是電影推薦器，只能從下面的電影資料卡代號選出三部。",
    `品牌：${input.brand}；題目：${input.topic}`,
    `最近用過（自動推薦要避開）：${(input.recentIds || []).join(", ") || "無"}`,
    "只輸出 JSON 陣列，每項只有 id 和一句繁體中文理由，不要補資料卡以外的內容。",
    JSON.stringify(shortCards),
  ].join("\n");
  try {
    const response = input.callModel ? await input.callModel(prompt) : await callConfiguredTextModelWithUsage(prompt, "openai");
    const allowed = new Set(candidates.map((movie) => movie.id));
    const recent = new Set((input.recentIds || []).map((id) => String(id).toUpperCase()));
    const modelResults = parseModelIds(response.text).filter((item) => allowed.has(item.id));
    const result: MovieRecommendation[] = [];
    for (const item of modelResults) {
      const movie = MOVIE_CARD_BY_ID[item.id];
      if (!movie || result.some((entry) => entry.movie.id === movie.id)) continue;
      result.push({ movie, reason: item.reason, recentlyUsed: recent.has(movie.id) });
    }
    for (const item of fallbackMovieRecommendations(input)) {
      if (result.length >= MOVIE_RECOMMEND_LIMIT || result.some((entry) => entry.movie.id === item.movie.id)) continue;
      result.push(item);
    }
    const calls = response.calls || [];
    const estimatedCostUsd = calls.reduce((sum, call) => sum + (call.estimatedCostUsd || 0), 0);
    result.sort((a, b) => Number(a.recentlyUsed) - Number(b.recentlyUsed));
    return { recommendations: result.slice(0, MOVIE_RECOMMEND_LIMIT), provider: calls.at(-1)?.provider || "openai", calls, estimatedCostUsd, estimatedCostTwd: estimatedCostUsd * USD_TO_TWD, fallback: false };
  } catch (error) {
    const calls = error instanceof MeteredTextModelError ? error.calls : [];
    return { ...fallback(), calls, provider: "keyword", estimatedCostUsd: calls.reduce((sum, call) => sum + (call.estimatedCostUsd || 0), 0), estimatedCostTwd: calls.reduce((sum, call) => sum + (call.estimatedCostUsd || 0), 0) * USD_TO_TWD };
  }
}
