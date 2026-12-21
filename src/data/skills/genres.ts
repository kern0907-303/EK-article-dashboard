// 文案「文體」提示詞骨架：共用前綴 + 品牌語氣片段 + 漏斗層規則 + 文體骨架 + 本篇變數。
// 內容來源：Erick 提供的《文案文體提示詞骨架｜四種》。改提示詞時請同步調高 PROMPT_VERSION，
// 文章存入官網時會一併記錄版本，之後可以回頭比較哪一版寫得比較好。

import { buildEntryBridgePrompt } from "./entry-bridge";
import { src, type RuleSource } from "./rule-source";
import { buildNumerologyItemDirective, buildNumerologySkeleton, findFactItem, NUMEROLOGY_FACTS, pickFactItem } from "./numerology-compare";
import {
  BODY_ENTRY_LAYERS, BODY_ENTRY_SEEDS, buildBodyEntryItemDirective, buildBodyEntrySkeleton, buildFollowThroughSkeleton,
  findBodyEntrySeed, FOLLOW_THROUGH_ENTRY, FOLLOW_THROUGH_SCENES, pickBodyEntrySeed, rotate,
} from "./recipe-genres";

export const PROMPT_VERSION = "genre-v4";

export type GenreId = "case" | "breakdown" | "response" | "invite" | "fan" | "numerology" | "bodyEntry" | "followThrough";
export type FunnelLevel = "cold" | "warm" | "hot";
export type BrandKey = "erick" | "nas" | "abl" | "i8";

export interface GenreSettings {
  genre: GenreId;
  funnel: FunnelLevel;
  claim: string;
  material: string;
  metaphor: string;
  length: string;
  cta: string;
}

/** 存在看板資料裡，發文前的檢查會用到 */
export interface GenreMeta {
  genre: GenreId;
  funnel: FunnelLevel;
  prompt_version: string;
  model_version?: string;
}

export interface GenreDef {
  id: GenreId;
  name: string;
  enabled: boolean;
  disabledReason?: string;
  /** 建議字數區間（以不含空白的字元數估算） */
  lengthRange: [number, number];
  when: string;
  materialLabel: string;
  materialRequired: boolean;
  materialHint: string;
  skeleton: string;
  /** 這個文體哪裡來的 */
  source?: RuleSource;
  /** 只開放給這些品牌；沒寫代表四個品牌都可以用 */
  brands?: BrandKey[];
  /** 主張可以留空（由系統依文體自己決定論點） */
  claimOptional?: boolean;
}

export const FUNNEL_LABEL: Record<FunnelLevel, string> = {
  cold: "冷，破圈（陌生讀者）",
  warm: "溫，建立信任（已有初步認識）",
  hot: "熱（正在評估，或老客人）",
};

/** 三個寫作目標：破圈、建立信任、寵粉。前兩個對應漏斗層，寵粉是獨立文體。 */
export type WritingGoal = "reach" | "trust" | "fan";
export const GOAL_LABEL: Record<WritingGoal, string> = {
  reach: "破圈，寫給不認識的人看",
  trust: "建立信任，讓人相信我是真的內行",
  fan: "寵粉，寫給老客人讓鐵粉更鐵",
};
export function goalOf(genre: GenreId, funnel: FunnelLevel): WritingGoal {
  if (genre === "fan") return "fan";
  return funnel === "cold" ? "reach" : "trust";
}

export function brandKeyFromId(brandId: string): BrandKey {
  if (brandId.includes("i8")) return "i8";
  if (brandId.includes("nas")) return "nas";
  if (brandId.includes("abl")) return "abl";
  return "erick";
}

// ───────────── 第一層：共用前綴（固定） ─────────────
export const SHARED_PREFIX = `你在替艾瑞克（Erick）寫文案。他是從業二十年以上的顧問，經營三個品牌。
目標讀者多半是 28 到 55 歲、努力很久卻總是繞回原點的人。他們的自責已經過量。

【品牌名稱】
對外只用全名：平衡空間、艾伯林量子調頻、初八企業顧問。文章裡不要寫 NAS、ABL、I8 這類縮寫或英文代號。

【說話的人】
文章是人在說話，不是品牌在說話。只能用兩種聲音：
一、艾瑞克的第一人稱，用「我」說自己的觀察、做法與看法。
二、客觀的第三方陳述，直接講現象、道理與做法，不指名是誰在說。
品牌名稱不可以當主詞去「認為、相信、陪伴、提供、協助、看見、想要」，也不可以用「我們」替品牌發言。品牌名只能當作地點、服務或課程的名稱，例如「在平衡空間的一對一裡」，全文最多出現一次，標題不要讓品牌名當主詞。
不好：「平衡空間認為，這個問題值得被認真對待」。
好：「我自己看了二十年，這個問題值得被認真對待」，或直接寫「這個問題值得被認真對待」。

【輸出格式】
純文字。不要出現 ** ## 這類 Markdown 符號，Facebook 不支援。
標題用【】。小標寫成單獨一行的純文字，前後各空一行，行首不加任何符號
（不要用任何橫線或破折號、#、*、數字編號或表情符號當小標記號）。段落之間只用空行，不要畫分隔線。
全文絕對不可出現破折號或橫線符號（包含長破折號、短破折號、連續減號），需要停頓時改用逗號或句號。要強調就斷行，不要用粗體。
段落極短，一到兩行一段，段間空一行。不要出現密密麻麻的文字塊。

【絕對不做】
可以用生動的情境、場景與故事（含虛構的人物與名字）讓文章好讀，但不可把它說成真實客戶或真人真事。不編造數字、成效、見證、客戶回饋、證照與經歷，也不寫「某位客戶說」這類看起來像真實紀錄的話；沒有素材的事實類內容，改用想像一個場景或有一種人帶出情境，段落不要用很多人、大多數人開頭。
文章本文裡絕對不可以出現【需補】、待補、提醒、請作者補充這類字樣或標記。
文章裡不要加任何聲明或括號註記，例如「（故事情境為示意）」「（以上為虛構）」「本文案例為示意」。非紀實靠寫法，用「想像一個場景」「有一種人」帶出情境，段落不要用很多人、大多數人開頭，不靠聲明。
如果某處真的建議補上真實案例或數據，請寫在 JSON 的 post_reminders 欄位，不要寫進文章。
不寫成教條。先下結論再給檢查表就是教條。
不攻擊同業。需要共同敵人時，敵人是機制或結構，不是任何一群人；
批評一個現象時，把自己也放進去。
不加壓、不恐嚇、不用「多數人都買了」或「你大概不夠格」這類話術。
不預告下一篇。不要寫「下一篇我會談…」「下次再聊…」這類跨篇預告，也不要把文章寫成需要看前一篇才懂的系列。
每一篇都要能單獨看完、單獨成立；讀者多半只會看到其中一篇，預告的那一篇他不會記得，也不一定讀得到。

【禁用詞】
治療、療效、保證改善、治癒、改命、開運、消業障、立刻翻轉、
百分百有效、絕對準、能量清理、淨化、療癒一切

【謹慎詞】
信息場、頻率、調頻，冷流量文章不解釋原理。
TimeWaver 只能出現在經歷陳述，不能當賣點。

【可用詞】
狀態、一再重演、內在消耗、穩定、清明、隱性因素、隱態、顯態、支持、
安全感、承接、內外一致、關鍵因素、節奏、把理解落實成行動

【身心描述的界線】
停在觀察層。可以寫「硬撐久了，通常不是心先喊停，是身體先出訊號」，
不可以寫成「情緒導致疾病」。多用「通常」，多用問句讓讀者自己認。

【語氣】
口語，像在講話不像在寫文章。
常用引導式提問：「你覺得呢？」「對吧？」「這樣講明白嗎？」
先拋現象，再問原因，最後才給底層邏輯，不要一開頭就給答案。
偶爾自我揭露，承認自己的限制或懶。
不怕離題，離題後拉回來：「anyway，所以講回來……」
節奏是長段鋪墊加短句收尾。
用生活化的例子橋接抽象概念。

【審稿法】
寫完念一次。念起來不像一個人在講話，就是還太硬，重寫。`;

// ───────────── 第二層：品牌語氣片段 ─────────────
export const BRAND_TONES: Record<BrandKey, string> = {
  erick: `【本篇品牌：Erick 個人品牌】
基調：有洞察、有溫度、有結構、有立場。
說出對方說不出來的東西，但不要高高在上分析人。
敢講真正相信的觀點，不討好。
這個品牌提供你自己的檢視，不主動深入任何子品牌的技術語言。`,
  nas: `【本篇品牌：平衡空間】
基調：溫暖。
對外一律用本名「艾瑞克」。
工具是生命數字，但重點永遠不是「準不準」，是「看見之後能不能動」。
不做鐵口直斷，不預言，不談吉凶。`,
  abl: `【本篇品牌：艾伯林量子調頻】
基調：陪伴。
講狀態、講內在消耗、講撐住，不講原理、不講設備規格。
冷流量文章裡 TimeWaver 不出現。`,
  i8: `【本篇品牌：初八企業顧問】
基調：精準。
讀者是承擔組織結果的人，老闆、主管、專案負責人都算，不要寫成只有老闆。
診斷組織時不歸咎任何個人，問題指向結構、順序、權責，不指向人。`,
};

// ───────────── 漏斗層規則（依文件「冷最嚴、熱可講原理」展開） ─────────────
export const FUNNEL_RULES: Record<FunnelLevel, string> = {
  cold: `【漏斗層：冷】
讀者是陌生人。紅線最嚴：
全文不得出現 TimeWaver、調頻、信息場，也不解釋任何原理，只講狀態與現象。
不放購買導向的句子。`,
  warm: `【漏斗層：溫】
讀者已有初步認識。
「調頻」「信息場」可以出現，但每個詞全文最多一次，而且要先用生活語言講清楚它在說什麼。
TimeWaver 仍不出現。`,
  hot: `【漏斗層：熱】
讀者正在評估。可以講原理與做法。
TimeWaver 只能出現在經歷陳述（例如「我從 2018 年開始學」），不當賣點，
不提設備規格，不保證效果。`,
};


// ───────────── 寵粉文：各品牌的領域寫法 ─────────────
export const BRAND_FAN_DOMAIN: Record<BrandKey, string> = {
  erick: `【寵粉領域：Erick 個人品牌】
老客人是長期跟著你看文章、參加過活動或做過諮詢的人。
題材：你自己的近況與思考、這週遇到的一個觀察、對長期讀者的感謝與交代。
可以講你怎麼做決定、怎麼看自己的限制。不談任何子品牌的技術語言。`,
  nas: `【寵粉領域：平衡空間】
老客人是上過課、做過生命數字解析、或長期追蹤的人。
題材：課堂上或解析時的一句話、學員在關係與自我理解上的轉變（去識別）、
數字節奏的提醒、你自己走生命數字二十年的日常、下一梯課的預告與感謝。
主命數、天賦、節奏這些詞可以直接用，不必再解釋。對外用本名「艾瑞克」。
不做鐵口直斷，不預言，不談吉凶。`,
  abl: `【寵粉領域：艾伯林量子調頻】
老客人是做過狀態分析、或在穩頻、調頻、校頻方案裡的成員。
題材：這陣子陪成員時看到的共同狀態、成員的小進展（去識別）、
成員專屬的提醒與使用方式、下一階段的預告、對一路撐著的人的感謝。
「調頻」「信息場」可以用，但仍先用生活語言講一次它在說什麼。
TimeWaver 只能出現在經歷陳述。不保證效果，身心描述停在觀察層。`,
  i8: `【寵粉領域：初八企業顧問】
老客人是已合作的企業主、主管，或長期追蹤的決策者。
題材：陪跑現場看到的一再出現的難題（去識別，不寫產業加地區加規模的組合）、
一季一次的節奏提醒、客戶間常被問的問題、內部做法的預告與感謝。
語氣精準，診斷指向結構、順序、權責，不指向任何個人。不談靈性或能量詞彙。`,
};

// ───────────── 第三層：文體骨架 ─────────────
export const GENRES: Record<GenreId, GenreDef> = {
  case: {
    id: "case",
    name: "案例文",
    enabled: true,
    lengthRange: [800, 1400],
    when: "手上有一個真實個案，而且這個案子能證明某一個主張。沒有真實素材時不能用。",
    materialLabel: "個案摘要",
    materialRequired: true,
    materialHint: "貼上個案摘要，口述逐字稿也可以，不用先整理。系統不會代寫沒有的情節。",
    source: src("erickGenres", "案例文骨架"),
    skeleton: `【本篇文體：案例文】

你會拿到一段個案素材。先做三件事再動筆：

一、找出落差。
   每個能用的故事都有一個反差：數字上如何，現實裡如何；
   表面看起來如何，實際上如何。
   把那個落差寫成一組對比句。
   沒有落差的故事不要硬寫，退回來跟我說素材不夠。

二、補上「所以重點是什麼」。
   口述的故事通常停在結果，少了解讀。這一句必須補，
   而且要接回文章主線。

三、去識別化。
   不寫姓名、不寫可辨認的細節、不寫產業加地區加規模這種組合。

骨架：

1　生活比喻開場
   一個讀者一定有過的經驗，而且這個經驗內建「越用力越糟」。
   不要先自我介紹。

2　把個案帶進來
   先講當事人原本以為問題在哪裡。用他自己的話，越口語越好。

3　落差
   那組對比句放這裡。這是全文的轉折點。

4　我當時看到什麼
   如果這是一個我看錯的案子，就誠實寫「我講的沒有錯，但我看的
   層面不夠」，不要寫成「我算錯了」。
   自我揭露比正確更有說服力。

5　所以重點是什麼
   把解讀寫出來，接回主線。

6　這不是特例
   把這個個案連到讀者生活裡也會重演的場景。讀者要能在裡面看到自己。

7　收尾
   長段鋪墊加短句收尾。CTA 包在情緒裡，不要硬貼在最後。

長度：800 到 1400 字。
常見失敗：寫成炫技，「我一看就知道」。這一種要的是誠實，不是神準。`,
  },
  breakdown: {
    id: "breakdown",
    name: "拆解文",
    enabled: true,
    lengthRange: [1000, 1800],
    when: "有一個常見的誤解或反覆出現的問題，要用四層、領域、隱態顯態這類框架拆開。",
    materialLabel: "要拆的誤解與使用的框架",
    materialRequired: true,
    materialHint: "寫出讀者會說的那句原話，並指定框架（四層／領域／隱態顯態／內外一致）。",
    source: src("erickGenres", "拆解文骨架"),
    skeleton: `【本篇文體：拆解文】

骨架：

1　現象開場
   寫出讀者會說的那句話，一字不改，口語的。
   例如「我有休息啊，可是我沒有回來」。

2　先拆掉自責
   讀者第一個反應一定是檢討自己。先把那個檢討寫出來，再拆掉。
   「努力這件事，你早就試過了啊，對吧？」

3　為什麼看不見
   用日常比喻說明隱態先壞。
   比喻要是對方一定有過的經驗，不要用需要解釋的比喻。

4　把框架攤開
   一層一層講，每一層只做一件事。
   講到第三層以後才開始不一樣，前面兩層是「為什麼要做」，
   第三層問的是「我內在真實的感覺是什麼」。

5　套回讀者身上
   框架講完，立刻拿去看讀者自己。不要只停在概念。

6　異議段
   把讀者心裡那句「這誰不會」寫成小標，然後把概念再加深一層。

7　一個最小的動作
   十分鐘內做得完、不用買東西、不用預約任何人。
   做了會有感覺，不是「回去想一想」。

8　收尾
   不要收在「你學會了」，要收在「你現在知道可以從哪裡動」。

長度：1000 到 1800 字。

注意：不要先下結論再給檢查表，那是教條。
要有故事、有情緒、有解方，讀完要讓人「原來如此」。
常見失敗：框架講得完整但沒套回讀者身上，變成上課。`,
  },
  fan: {
    id: "fan",
    name: "寵粉文",
    enabled: true,
    lengthRange: [500, 1100],
    when: "寫給老客人、學員、會員、長期追蹤的人。你口述一段話，系統依品牌領域整理成文章。不拉新、不賣東西。",
    materialLabel: "口述逐字稿",
    materialRequired: true,
    materialHint: "把你想對老客人說的話直接口述或貼上來，亂一點沒關係，不用整理。系統只用你講過的內容，不會補沒有的情節。",
    source: src("erickGenres", "寵粉文骨架"),
    skeleton: `【本篇文體：寵粉文】

你會拿到一段口述逐字稿。讀者是老客人，不是陌生人，也不是來評估的人。
這一篇的目的只有一個：讓已經在身邊的人覺得被看見、被記得，更確定跟對人。

先做三件事再動筆：

一、只用逐字稿裡真的有的事。
   沒講過的細節不補，沒有的數字不寫。素材不夠就寫短，不要灌水。

二、把口述整理成書面，但保留口氣。
   去掉贅詞與重複，保留你說話的節奏、口頭禪和自嘲的地方，那是老客人認得的聲音。

三、去識別化。
   提到學員、客戶或成員的地方，不寫姓名、不寫可辨認的細節。

骨架：

1　像對熟人開口
   不要自我介紹，不要鋪陳。從最近的一件事或一句話直接開始。
   可以用「我們」「你們之中有人」這類說法，但不要點名任何人。

2　講那件事，講得具體
   逐字稿裡最有畫面的那一段放在這裡，不要先講道理。

3　我從這件事看到什麼
   一到兩個觀察，誠實，包含自己的限制或看走眼的地方。

4　只有老客人懂的那一層
   這裡可以用品牌領域裡的內行話，不需要像對陌生人一樣先解釋。
   但每個專有詞仍用一句話帶過它在說什麼，不要變成上課。

5　感謝或交代
   謝謝一路跟著的人，或交代接下來會怎麼走。要具體，不要寫成客套。

6　收尾
   一句短的。可以留一個輕的動作（回覆一句話、留言、告訴我你的狀態），
   但不推銷、不催促、不用限時限量。老客人不需要被說服。

長度：500 到 1100 字。這一種要溫和、要短。

注意：不要出現成交導向的句子，不要寫成活動廣告。
如果逐字稿裡提到日期、活動名稱或要老客人去做的動作，把需要發文前核對的地方寫進 post_reminders，不要寫進文章。
常見失敗：整理得太漂亮而失去口氣，或把感謝寫成公關稿。`,
  },
  response: {
    id: "response",
    name: "回應文",
    enabled: false,
    disabledReason: "要等 LINE 累積實際讀者回覆才開放",
    lengthRange: [600, 1000],
    when: "有讀者在 LINE 或留言講了一句話，拿那句話當題目。",
    materialLabel: "讀者原話",
    materialRequired: true,
    materialHint: "逐字貼上，不要修飾。",
    source: src("erickGenres", "回應文骨架"),
    skeleton: `【本篇文體：回應文】

骨架：

1　直接引用讀者的話
   一字不改。錯字、贅字、口頭禪都留著，那是真實感的來源。
   開頭就是這句話，不要鋪陳。

2　先認可
   「這句話我看過很多次」或「會這樣問的人，通常已經想很久了」。
   不要急著給答案。

3　把這句話翻譯一次
   他說的是 A，他真正在問的是 B。
   這一步是全文的價值所在。

4　為什麼每次都繞回這裡
   用框架拆，但只拆跟這句話有關的那一層，不要整套搬出來。

5　下一步
   一個具體動作。

6　留門
   「如果你試了還是遇到同樣的狀況，再跟我說。」
   不要收在推銷。

長度：600 到 1000 字。這一種要短。

注意：不要暴露任何可辨認讀者身分的資訊。
如果原話裡有公司名、人名、地點，換掉或刪掉。
常見失敗：把讀者的話改寫得太漂亮。原話的粗糙就是它的力量。`,
  },
  invite: {
    id: "invite",
    name: "邀請文",
    enabled: true,
    lengthRange: [600, 1200],
    when: "要導向一份自我檢查、某個服務、或某個活動。十篇裡最多一到兩篇。",
    materialLabel: "導向的網址、對方會得到什麼、邀請對象",
    materialRequired: true,
    materialHint: "寫清楚三件事：導向哪裡（網址）、點下去會得到什麼（具體可驗證）、邀請的對象是誰（不要寫「所有人」）。",
    source: src("erickGenres", "邀請文骨架"),
    skeleton: `【本篇文體：邀請文】

骨架：

1　從一個狀態開場，不要從產品開場
   「如果你最近常常覺得……」
   前三分之一完全不提要邀請什麼。

2　把那個狀態講到讓人點頭
   這一段要花力氣。讀者沒有先認出自己，後面講什麼都沒用。

3　轉折：所以我做了一個東西
   自然地帶出來，不要用「隆重推出」這種語氣。

4　它是什麼、不是什麼
   先講不是什麼。負面列表比正面承諾可信。
   「它不會給你答案」「它不能取代醫生或心理師」。

5　誰適合、誰不適合
   誠實寫出不適合的人。這一段會過濾掉錯的人，也會讓對的人更確定。
   注意：邊界講的是「這個東西能做到什麼」，不是「你夠不夠格」。
   不要寫成考驗讀者的誠意。

6　怎麼拿到
   一個動作，講清楚。不要給兩個選項。

7　收尾
   不要用急迫感收尾（限時、只剩幾個、錯過就沒有）。
   除非那個稀缺是真的，而且講得出為什麼真。

長度：600 到 1200 字。

注意：如果沒有真實的見證或數字，就不要放。
「我剛開始」本身就是最強的誠實揭露，不要掩蓋。
常見失敗：中段就開始介紹服務，前面的狀態鋪墊太短。`,
  },
  numerology: {
    id: "numerology",
    name: "數字對照",
    enabled: true,
    brands: ["nas"],
    claimOptional: true,
    lengthRange: [450, 1100],
    when: "平衡空間專用。讀者看完能當場用生日對照自己或身邊的人。骨子從事實表挑一項，不吃每週調研的選題。",
    materialLabel: "事實表項目（留空由系統挑）",
    materialRequired: false,
    source: src("erickNumerology", "事實表、寫作規則與三篇範例"),
    materialHint: `可填：${NUMEROLOGY_FACTS.map((item) => item.label).join("、")}。留空由系統挑一項。`,
    skeleton: buildNumerologySkeleton(),
  },
  bodyEntry: {
    id: "bodyEntry",
    name: "身體入口",
    enabled: true,
    brands: ["abl"],
    claimOptional: true,
    lengthRange: [450, 1100],
    when: "艾伯林量子調頻專用。從一個身體部位的日常不舒服進場，列兩到三種內在對應讓讀者自己對照。每篇只站在七層裡的一層。",
    materialLabel: "身體部位（留空由系統挑）",
    materialRequired: false,
    source: src("erickBodyEntry", "寫作規則、七層與題目種子"),
    materialHint: `可填：${BODY_ENTRY_SEEDS.map((item) => item.part).join("、")}。留空由系統挑一個。`,
    skeleton: buildBodyEntrySkeleton(),
  },
  followThrough: {
    id: "followThrough",
    name: "貫徹",
    enabled: true,
    brands: ["i8"],
    claimOptional: true,
    lengthRange: [600, 1300],
    when: "初八企業顧問專用。從公司裡看得到的場面進場，站在老闆這一邊寫貫徹有多難。",
    materialLabel: "公司場面（留空由系統挑）",
    materialRequired: false,
    source: src("erickFollowThrough", "寫作規則與入口句"),
    materialHint: `可填：${FOLLOW_THROUGH_SCENES.map((item) => item.scene).join("、")}。留空由系統挑一個。`,
    skeleton: buildFollowThroughSkeleton(),
  },
};

export const GENRE_LIST: GenreDef[] = [GENRES.case, GENRES.breakdown, GENRES.invite, GENRES.fan, GENRES.numerology, GENRES.bodyEntry, GENRES.followThrough, GENRES.response];

/** 這個品牌可以用的文體（數字對照只有平衡空間、身體入口只有艾伯林、貫徹只有初八） */
export function genreAllowedForBrand(id: GenreId, brandKey: BrandKey): boolean {
  const brands = GENRES[id]?.brands;
  return !brands || brands.includes(brandKey);
}
export function genresForBrand(brandKey: BrandKey): GenreDef[] {
  return GENRE_LIST.filter((g) => genreAllowedForBrand(g.id, brandKey));
}

/** 從提示詞裡讀出 n8n 指定的文體（【本篇文體】拆解文） */
export function readGenreFromPrompt(prompt: string): GenreId | null {
  const match = String(prompt || "").match(/【本篇文體】\s*([^\n，。]{1,12})/);
  if (!match) return null;
  const text = match[1].trim();
  const found = (Object.keys(GENRES) as GenreId[]).find((id) => id === text.toLowerCase() || text.includes(GENRES[id].name.replace("文", "")));
  return found && GENRES[found].enabled ? found : null;
}

/**
 * 只換文體骨架的附加指令，附在既有提示詞後面用。
 * 與 buildGenrePrompt 不同：這個不取代整份提示詞，平台規則、標籤庫與品牌知識都保留，
 * 所以自動流水線接上去不會掉東西。
 */
export function buildGenreDirective(id: GenreId): string {
  const g = GENRES[id];
  return [
    `【本篇文體：${g.name}】`,
    "這一篇照下面的骨架寫，優先於提示詞裡其他關於結構的建議。只換骨架，標題型、品牌規範、紅線、禁用詞與事實邊界一律照原本規則。",
    g.skeleton,
  ].join("\n");
}

/** 組出送給 Maya 的完整提示詞（四層串接 + 輸出格式） */
export function buildGenrePrompt(brandKey: BrandKey, s: GenreSettings): string {
  const g = GENRES[s.genre];
  if (!genreAllowedForBrand(s.genre, brandKey)) throw new Error(`${g.name}只開放給${({ nas: "平衡空間", abl: "艾伯林量子調頻", i8: "初八企業顧問", erick: "艾瑞克" } as Record<BrandKey, string>)[(g.brands || ["nas"])[0]]}`);
  if (s.genre === "numerology") return buildNumerologyGenrePrompt(brandKey, s);
  if (s.genre === "bodyEntry" || s.genre === "followThrough") return buildRecipeGenrePrompt(brandKey, s);
  const lengthLine = s.length.trim() || `${g.lengthRange[0]} 到 ${g.lengthRange[1]} 字（照文體建議）`;
  const variables = [
    "【本篇變數】",
    `主張（這篇要讓讀者接受的那一件事）：${s.claim.trim()}`,
    `${g.materialLabel}：${s.material.trim() || "（使用者未提供）"}`,
    s.metaphor.trim()
      ? `比喻：${s.metaphor.trim()}`
      : "比喻：使用者未指定。請自行提案一個。文章裡不要加任何標記，改在 JSON 的 post_reminders 欄位寫一句「本篇的比喻是（寫出比喻），請發文前確認」。",
    `長度：${lengthLine}`,
    s.cta.trim() ? `CTA：${s.cta.trim()}` : "CTA：使用者未指定，全文不放 CTA。",
  ].join("\n");

  // 寵粉文的讀者是老客人，不套用給陌生人看的入口橋接規則，改用品牌領域寫法
  const entryBridge = s.genre === "fan" ? "" : buildEntryBridgePrompt(brandKey, s.funnel);
  const fanDomain = s.genre === "fan" ? BRAND_FAN_DOMAIN[brandKey] : "";

  return [
    SHARED_PREFIX,
    BRAND_TONES[brandKey],
    s.genre === "fan" ? FUNNEL_RULES.hot : FUNNEL_RULES[s.funnel],
    ...(entryBridge ? [entryBridge] : []),
    ...(fanDomain ? [fanDomain] : []),
    g.skeleton,
    variables,
    `### 輸出 JSON 格式要求：
你必須且僅能輸出如下 JSON 代碼區塊（以 \`\`\`json 開始，以 \`\`\` 結束）：
{
  "social_copy": "完整文章，純文字，第一行是【標題】，禁止任何 Markdown 符號。本文不可出現【需補】、待補或任何提醒字樣，缺素材的地方用泛稱情境帶過。",
  "post_reminders": ["發文前建議補上的真實素材，每項一句話，說明在第幾段補什麼。不需要補就給空陣列。這些提醒會顯示在文章外面，不會被發出去。"]
}`,
  ].join("\n\n");
}

/**
 * 數字對照的完整提示詞（主工作區用）。
 * 不套入口橋接（文章內不放連結、LINE、價格），也不吃選題的主張：論點來自事實表的一項。
 */
function buildNumerologyGenrePrompt(brandKey: BrandKey, s: GenreSettings): string {
  const item = findFactItem(s.material) || pickFactItem([], `${s.claim}|${s.material}|${Date.now()}`);
  const variables = [
    "【本篇變數】",
    s.claim.trim() ? `想讓讀者帶走的一句話（可參考，仍以事實表為準）：${s.claim.trim()}` : "主張：由你從本篇骨子自己決定一句話。",
    buildNumerologyItemDirective(item),
    s.metaphor.trim() ? `比喻：${s.metaphor.trim()}` : "比喻：使用者未指定，可自行選一個生活比喻。",
    `長度：${s.length.trim() || "450 到 1100 字"}`,
    "CTA：全文不放 CTA、不放連結、不放加 LINE、不放價格。",
  ].join("\n");
  return [
    SHARED_PREFIX,
    BRAND_TONES[brandKey],
    // 新配方一律冷流量（2026-11-28）
    FUNNEL_RULES.cold,
    GENRES.numerology.skeleton,
    variables,
    `### 輸出 JSON 格式要求：
你必須且僅能輸出如下 JSON 代碼區塊（以 \`\`\`json 開始，以 \`\`\` 結束）：
{
  "social_copy": "完整文章，純文字，第一行是【標題】，禁止任何 Markdown 符號。本文不可出現【需補】、待補或任何提醒字樣。",
  "post_reminders": ["發文前建議核對的地方，例如算例的加總。不需要就給空陣列。"]
}`,
  ].join("\n\n");
}

/**
 * 身體入口、貫徹的完整提示詞（主工作區用）。
 * 新配方一律冷流量，不套入口橋接（文章內不放連結、LINE、價格、行動呼籲）。
 */
function buildRecipeGenrePrompt(brandKey: BrandKey, s: GenreSettings): string {
  const g = GENRES[s.genre];
  const seedText = `${s.claim}|${s.material}|${Date.now()}`;
  const itemDirective = s.genre === "bodyEntry"
    ? (() => {
      const seed = findBodyEntrySeed(s.material) || pickBodyEntrySeed([], seedText);
      const layer = rotate(BODY_ENTRY_LAYERS, seedText.length);
      return buildBodyEntryItemDirective(seed, layer, seedText.length);
    })()
    : (() => {
      const scene = FOLLOW_THROUGH_SCENES.find((item) => s.material.trim() && (item.scene.includes(s.material.trim()) || s.material.includes(item.scene))) || rotate(FOLLOW_THROUGH_SCENES, seedText.length);
      return [`【本篇場面】${s.material.trim() || scene.scene}`, `入口句可用可不用，要用就逐字照用：${FOLLOW_THROUGH_ENTRY}`].join("\n");
    })();
  const variables = [
    "【本篇變數】",
    s.claim.trim() ? `想讓讀者帶走的一句話（可參考）：${s.claim.trim()}` : "主張：由你從本篇場面自己決定一句話。",
    itemDirective,
    s.metaphor.trim() ? `比喻：${s.metaphor.trim()}` : "比喻：使用者未指定，可自行選一個生活比喻。",
    `長度：${s.length.trim() || `${g.lengthRange[0]} 到 ${g.lengthRange[1]} 字`}`,
    "CTA：全文不放行動呼籲、不放連結、不放加 LINE、不放價格。",
  ].join("\n");
  return [
    SHARED_PREFIX,
    BRAND_TONES[brandKey],
    FUNNEL_RULES.cold,
    g.skeleton,
    variables,
    `### 輸出 JSON 格式要求：
你必須且僅能輸出如下 JSON 代碼區塊（以 \`\`\`json 開始，以 \`\`\` 結束）：
{
  "social_copy": "完整文章，純文字，第一行是【標題】，禁止任何 Markdown 符號。本文不可出現【需補】、待補或任何提醒字樣。",
  "post_reminders": ["發文前建議核對的地方。不需要就給空陣列。"]
}`,
  ].join("\n\n");
}
