import { ABL_BRAND_CONTEXT } from "@/data/brands/abl";
import { I8_BRAND_CONTEXT } from "@/data/brands/i8";
import { NAS_BRAND_CONTEXT } from "@/data/brands/nas";
import { movieCardDirective, type MovieCard } from "./movie-cards";
import { MOVIE_ECHO_DEMO_TEXT } from "./demo";

export const MOVIE_ECHO_MODEL = "claude-sonnet-4-6";
export const MOVIE_ECHO_MIN_CHARS = 900;
export const MOVIE_ECHO_MAX_CHARS = 1500;

const BRAND_CONTEXT: Record<string, string> = { nas: NAS_BRAND_CONTEXT, abl: ABL_BRAND_CONTEXT, i8: I8_BRAND_CONTEXT };

export function brandContextForMovieEcho(brand: string): string {
  return BRAND_CONTEXT[String(brand || "").toLowerCase()] || "";
}

function sharedRules(): string {
  return [
    "你是繁體中文 Facebook 長文編輯。只回傳 JSON：{\"title\":\"\",\"body\":\"\",\"hashtags\":[\"\"]}，不要加 Markdown 圍欄。title 10 到 25 字、是一個畫面，不用【】；body 是正文；hashtags 只放 3 到 5 個中文主題標籤。",
    "正文 900 到 1500 字（不含標題、標籤和最後一行聲明）。像當面講故事給朋友聽，一段一到三句，每句 30 字以內；念起來會打結的句子就拆開。",
    "說理段落全文加起來不超過四分之一；能用一個動作講的，不要用一段道理講。角色看懂了什麼只用一句話。日常人物只寫一件事和一個小改變，不寫成問題全部解決或見證。",
    "不要寫「關鍵因素」「承接」「重新定義」「起點」「落地」這類抽象詞。電影最多佔全文一半。",
    "不要用『卡』形容讀者，不要把虛構情境寫成真實客戶。不要寫題目沒有給的測驗名稱、課程名稱、網址、價格、堂數、日期或數字。",
    "品牌全名最多出現一次，不當主詞，前後不留空格。標籤只用 3 到 5 個中文詞，不放英文帳號名。",
    "平衡空間若提生日數字，要寫清楚是哪個數字，解釋只能用品牌資料裡有的；不確定就只寫這個人平常怎麼做。",
    "明確對比句最多兩句；不要連續使用先否定再肯定的句法。",
    "電影資料卡是唯一劇情來源：不可補卡片沒有的新事件、新物品、新對白；可以把卡片動作寫得更有畫面。",
    "首段放在電影正在發生的動作，接著讓物件、角色看懂的事與讀者主題相扣，再寫一位電影以外、有名字的人做的日常事情。",
    "電影要再次出現，說清楚哪些事仍要讀者自己做；最後回到同一個物件，問讀者一件具體的生活問題。",
  ].join("\n");
}

export function buildMovieEchoWritingPrompt(input: {
  brand: string;
  topic: string;
  movie: MovieCard;
  previous?: string;
  problems?: Array<{ item: string; sentence: string; fix: string }>;
}): string {
  const rewrite = Boolean(input.previous);
  const demo = input.movie.id === "KFP" ? "（選到功夫熊貓時，不提供示範稿。）" : `示範稿只學節奏與段落順序，不可沿用其中人名、句子、課程資訊：\n${MOVIE_ECHO_DEMO_TEXT}`;
  return [
    sharedRules(),
    `品牌語氣與紅線：\n${brandContextForMovieEcho(input.brand)}`,
    `題目：${input.topic}`,
    movieCardDirective(input.movie),
    "固定骨架：電影最有動作的一幕開場（兩三句內看出片名）→關鍵物件→角色看懂了什麼→接到主題→一位有名字的人先做具體日常再寫原因→電影再出現且說清楚仍要自己做→一個下一步→物件回來並問具體問題。",
    demo,
    rewrite ? `上一版 JSON：\n${input.previous}\n\n實際檢查問題（只修列出的問題，其他段落盡量保留）：\n${JSON.stringify(input.problems || [])}` : "現在寫出一篇完整文章，請回傳符合格式的 JSON。",
  ].join("\n\n");
}

export function buildMovieEchoAuditPrompt(text: string, movie: MovieCard): string {
  return [
    "檢查下面的電影呼應文章，只輸出 JSON，不要加說明：",
    '{"problems":[{"item":"缺少哪一項","sentence":"正文原句；整段缺少時可為空","fix":"具體修改方向"}],"daily_person":"正文中電影以外、有名字的日常人物","movie_facts":[{"sentence":"正文中的電影情節原句","card_evidence":"電影卡支持這句的原文，找不到就空字串"}]}',
    "請檢查：開頭是否有動作且看得出電影；在提到課程或服務前是否寫出角色看懂了什麼；是否有電影以外的人名且先有具體行動再說原因；電影是否再次出現且說明仍要自己做；結尾是否回到物件並問具體問題。movie_facts 要列出正文每一句電影情節，card_evidence 必須逐句引用資料卡支持內容；卡片找不到的新增地點、物品、事件或對白要列為問題。只列沒有做到的項目。",
    `選定電影資料卡：\n${movieCardDirective(movie)}`,
    `正文：\n${text}`,
  ].join("\n\n");
}
