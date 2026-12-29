import { ABL_BRAND_CONTEXT } from "@/data/brands/abl";
import { I8_BRAND_CONTEXT } from "@/data/brands/i8";
import { NAS_BRAND_CONTEXT } from "@/data/brands/nas";
import { movieCardDirective, type MovieCard } from "./movie-cards";
import { MOVIE_ECHO_DEMO_TEXT } from "./demo";

export const MOVIE_ECHO_MODEL = "claude-opus-5-6";
export const MOVIE_ECHO_AUDIT_MODEL = "claude-sonnet-4-6";
export const MOVIE_ECHO_MIN_CHARS = 1000;
export const MOVIE_ECHO_MAX_CHARS = 1400;

const BRAND_CONTEXT: Record<string, string> = { nas: NAS_BRAND_CONTEXT, abl: ABL_BRAND_CONTEXT, i8: I8_BRAND_CONTEXT };

export const MOVIE_ECHO_DAILY_NAMES = [
  "佩珊", "怡君", "佳蓉", "雅雯", "思妤", "淑芬", "婉婷", "欣怡", "雅婷", "靜怡",
  "家豪", "志宏", "俊傑", "柏翰", "建宏", "文彥", "承恩", "冠廷", "宇軒", "偉成",
  "郁涵", "品妍", "心怡", "宜芳", "佳穎", "芷晴", "語彤", "庭安", "昱辰", "子晴",
] as const;

export function pickMovieEchoDailyName(recentNames: readonly string[] = []): string {
  const recent = new Set(recentNames.slice(-10));
  const available = MOVIE_ECHO_DAILY_NAMES.filter((name) => !recent.has(name));
  const pool = available.length ? available : [...MOVIE_ECHO_DAILY_NAMES];
  return pool[Math.floor(Math.random() * pool.length)] || MOVIE_ECHO_DAILY_NAMES[0];
}

export function brandContextForMovieEcho(brand: string): string {
  return BRAND_CONTEXT[String(brand || "").toLowerCase()] || "";
}

function sharedRules(): string {
  return [
    "你是繁體中文 Facebook 長文編輯。只回傳 JSON：{\"title\":\"\",\"body\":\"\",\"hashtags\":[\"\"]}，不要加 Markdown 圍欄。title 10 到 25 字、是一個畫面，不用【】；body 是正文；hashtags 只放 3 到 5 個中文主題標籤。",
    "電影資料卡是唯一劇情來源。品牌紅線、題目沒有給的價格、日期、堂數、網址、測驗名稱與課程名稱都不要寫。不要自己寫「以上故事純屬虛構，如有雷同，純屬巧合」或其他虛構聲明，程式會在最後加上。",
    "你在替艾瑞克寫一篇 Facebook 長文。讀者滑手機時看到，會因為故事停下來，讀到最後想起自己的一件事。",
    "像坐在對面講給朋友聽。先讓人看見畫面，再讓人明白。角色在做什麼、怕什麼、哪一刻變了，寫出來；不要把劇情一條一條交代完。整部電影只挑一到兩幕來寫，其他一句帶過。",
    "短句為主，長短交錯。同一個動作放在同一段，不要每句都換行。每一句都要第一眼就懂，要停下來想的句子就換成直接的說法。",
    "順序大致是：電影裡最有動作的一幕，讓人知道是哪部片；那個關鍵物件；角色看懂了什麼，一句話講完；一位有名字的平常人，做了一件很小的事，有了一點很小的改變；回到電影，說清楚哪些事還是要自己去做；一個下一步；最後物件再出現，問讀者一件具體的事。段落之間要自然接過去，不要讓人看出在換段。",
    "道理少講。能用一個動作說完的，就不要再解釋一次。不要用「不是什麼，是什麼」來下結論，全文最多一次。",
    "品牌名最多出現一次，用一句平常話帶到，像朋友順口提起。品牌名不要當主詞；把「初八企業顧問陪老闆聊事情」改成「我陪老闆聊事情，也常常從這裡聊起」。身體和情緒的變化不要寫，也不要寫「她說她後來好多了」。",
    "正文大約 1000 到 1400 字。",
  ].join("\n");
}

export function buildMovieEchoWritingPrompt(input: {
  brand: string;
  topic: string;
  movie: MovieCard;
  dailyPersonName?: string;
  previous?: string;
  problems?: Array<{ item: string; sentence: string; fix: string; mustFix?: boolean }>;
}): string {
  const demo = input.movie.id === "KFP" ? "（選到功夫熊貓時，不提供示範稿。）" : `示範稿照舊放在後面，只學節奏與段落順序，不可沿用其中人名、句子、課程資訊：\n${MOVIE_ECHO_DEMO_TEXT}`;
  return [
    sharedRules(),
    `品牌語氣與紅線：\n${brandContextForMovieEcho(input.brand)}`,
    `題目：${input.topic}`,
    `日常人物名字：${input.dailyPersonName || pickMovieEchoDailyName()}。請用這個名字寫一位虛構的平常人，不要寫成真實客戶。`,
    movieCardDirective(input.movie),
    "改寫前後的例子：\n太平：後來娜娜找到辛巴，說家鄉已經荒掉了。辛巴還是搖頭，不肯回去。\n有畫面：娜娜說，家鄉已經荒掉了，回去吧。辛巴搖頭。怎麼會不想家。只是當年離開的時候，刀疤說過，永遠別回來。\n\n難懂：比利看懂的，是舊的指標在保護誰、又在擋住什麼。\n第一眼就懂：比利發現，大家看了很多年的那個數字，選不出會贏球的人。",
    demo,
    input.previous ? `上一版 JSON：\n${input.previous}\n\n只修必要問題，其他段落不要重寫：\n${JSON.stringify(input.problems || [])}` : "現在寫出一篇完整文章，請回傳符合格式的 JSON。",
  ].join("\n\n");
}

export function buildMovieEchoAuditPrompt(text: string, movie: MovieCard): string {
  return [
    "只檢查一件事：正文有沒有寫出電影資料卡沒有的情節。只輸出 JSON，不要加說明。",
    '{"movie_facts":[{"sentence":"正文原句","card_evidence":"電影卡支持這句的原文，找不到就空字串"}]}',
    "動作、表情、心情的描寫不算卡片以外的情節。可以：「辛巴搖頭，不敢看娜娜。」（卡片有「辛巴還是不肯回去」）。不可以：「萊莉跑進爸媽的房間。」（卡片只說萊莉回家）。換地點、多一件事、多一個物品、多一句對白、前後順序跟卡片相反，都要列出。",
    `電影資料卡：\n${movieCardDirective(movie)}`,
    `正文：\n${text}`,
  ].join("\n\n");
}

export function buildMovieEchoRepairPrompt(text: string, problems: Array<{ item: string; sentence: string; fix: string }>, movie: MovieCard): string {
  return [
    "只修下面列出的必要問題。其他段落一個字都不要動。只輸出 JSON，不要加說明。",
    '{"fixes":[{"original":"正文原句","replacement":"只改這一句"}]}',
    "replacement 不可新增資料卡沒有的地點、人物、物品、事件或對白；動作、表情、心情可以保留。original 必須逐字來自正文。找不到或正文出現不只一次的句子不要改。",
    `電影資料卡：\n${movieCardDirective(movie)}`,
    `正文：\n${text}`,
    `必要問題：\n${JSON.stringify(problems)}`,
  ].join("\n\n");
}
