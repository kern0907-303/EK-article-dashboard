import { MOVIE_CARDS_BY_BRAND, type MovieCard } from "./movie-cards";

export const MOVIE_RECOMMEND_LIMIT = 3;

export interface MovieRecommendation {
  movie: MovieCard;
  reason: string;
  recentlyUsed: boolean;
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
  const cards = [...(MOVIE_CARDS_BY_BRAND[brand.toLowerCase() as keyof typeof MOVIE_CARDS_BY_BRAND] || [])];
  return cards
    .map((movie, index) => ({ movie, index, score: keywordScore(movie, topic), recent: recent.has(movie.id) }))
    .sort((a, b) => Number(a.recent) - Number(b.recent) || b.score - a.score || a.index - b.index)
    .map((entry) => entry.movie);
}

/** 推薦只讀瀏覽器帶來的 recentIds，不查資料庫；推薦失敗時也能繼續手動選片。 */
export function fallbackMovieRecommendations(input: { brand: string; topic: string; recentIds?: readonly string[] }): MovieRecommendation[] {
  const recent = new Set((input.recentIds || []).map((id) => String(id).toUpperCase()));
  return orderedCandidates(input.brand, input.topic, input.recentIds || []).slice(0, MOVIE_RECOMMEND_LIMIT).map((movie) => {
    const keyword = movie.suitableTopics.split("、").find((word) => String(input.topic || "").includes(word));
    return {
      movie,
      recentlyUsed: recent.has(movie.id),
      reason: keyword ? `適合題目中的「${keyword}」` : `角色做的事能對應「${movie.characterAction}」`,
    };
  });
}

export function findRecommendedMovie(value: string, brand: string): MovieCard | null {
  const normalized = String(value || "").trim().toUpperCase();
  return (MOVIE_CARDS_BY_BRAND[brand.toLowerCase() as keyof typeof MOVIE_CARDS_BY_BRAND] || [])
    .find((movie) => movie.id.toUpperCase() === normalized || movie.title === value) || null;
}
