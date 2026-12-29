import { checkMovieEchoProgramRules } from "./movie-echo/check";
import { buildMovieEchoWritingPrompt } from "./movie-echo/prompt";
import { MOVIE_ECHO_DEMO_TEXT } from "./movie-echo/demo";

export interface SpecialWritingDefinition {
  id: "movie-echo";
  name: string;
  description: string;
  brands: readonly string[];
  prompt: typeof buildMovieEchoWritingPrompt;
  check: typeof checkMovieEchoProgramRules;
  demo: string;
}

export const SPECIAL_WRITING_REGISTRY: readonly SpecialWritingDefinition[] = [{
  id: "movie-echo",
  name: "電影呼應",
  description: "從電影的一個動作與物件，接到讀者正在面對的事。",
  brands: ["nas", "abl", "i8"],
  prompt: buildMovieEchoWritingPrompt,
  check: checkMovieEchoProgramRules,
  demo: MOVIE_ECHO_DEMO_TEXT,
}];

export function getSpecialWriting(id: string): SpecialWritingDefinition | null {
  return SPECIAL_WRITING_REGISTRY.find((item) => item.id === id) || null;
}
