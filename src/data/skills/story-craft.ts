export type StoryBrand = "nas" | "abl" | "i8" | "erick";

export interface StoryCandidate {
  brandId: StoryBrand | string | null;
  prompt: string;
  scheduledAt?: string | null;
  id?: string;
}

export interface StorySelection {
  selected: boolean;
  reason: string;
  technique: string;
  original_scheduled_at: string | null;
  confirm_status: "pending" | "rewrite_requested" | "approved" | "normal_requested";
  feedback: string;
  source_prompt?: string;
  blueprint?: StoryBlueprint;
}

export interface StoryBlueprintStep {
  name: string;
  paragraphs: number[];
  purpose?: string;
}

export interface StoryBlueprint {
  technique: string;
  steps: StoryBlueprintStep[];
  callback_detail: string;
}

export interface StoryBlueprintAuditStep {
  name: string;
  paragraph: number | null;
  sentence: string;
  found: boolean;
}

export interface StoryBlueprintAudit {
  steps: StoryBlueprintAuditStep[];
}

export const STORY_TECHNIQUES = [
  "預期反轉：日常期待 → 具體落差 → 新理解",
  "三段節奏：第一個細節 → 第二個細節 → 第三個細節後轉折",
  "身份落差：表面位置 → 實際代價 → 一個選擇",
  "資訊落差：讀者先看到行動 → 後面才揭開關鍵",
  "物件回扣：一個物件出現 → 承載關係 → 結尾回到物件",
  "選擇代價：想要的事 → 當下阻力 → 願意承擔的選擇",
  "誤解轉開：對話中的誤會 → 看見對方在意的事 → 關係移動",
  "持續累積：小動作反覆出現 → 累積成改變 → 留下一個動作",
  "幽默卸壓：尷尬細節 → 輕微誇張 → 真正的難處",
  "回扣：前段一句話或物件 → 中段轉義 → 結尾重新出現",
  "物件三次互動：物件登場 → 第二次出現意思改變 → 第三次出現帶出原因 → 錯過或選擇 → 結尾回扣",
] as const;

export const STORY_ABSTRACT_TERMS = ["組織協作", "角色權責", "管理節奏", "負荷來源整理", "角色盤點"] as const;

type StoryEnvironment = { STORY_MODE_ENABLED?: string; STORY_PREVIEW_OFFLINE?: string; NODE_ENV?: string };

/** 故事稿功能旗標。未設定或不是 true 時，週批次維持一般 FB 流程。 */
export function isStoryModeEnabled(env: StoryEnvironment = process.env): boolean {
  return env.STORY_MODE_ENABLED === "true";
}

/** 保底稿只能在測試環境使用；正式環境即使誤設也不可產出模板文章。 */
export function isStoryPreviewOfflineAllowed(env: StoryEnvironment = process.env): boolean {
  return env.NODE_ENV === "test" && env.STORY_PREVIEW_OFFLINE === "1";
}

const STORY_SIGNAL = /(他|她|老闆|員工|主管|客人|男友|女友|家人|孩子|關係|對方|躺下|吃飯|回信|訊息|補位|月薪|年薪|日常|明明|卻|最後)/u;

/** research 週批次：來源相同，只用建立時間的台北星期判斷，避免把每日補洞挑進來。 */
export function isWeeklyResearchBatch(source: unknown, createdAt: string, timeZone = "Asia/Taipei"): boolean {
  if (source !== "research") return false;
  const date = new Date(createdAt);
  if (!Number.isFinite(date.getTime())) return false;
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(date) === "Mon";
}

function candidateScore(entry: StoryCandidate): number {
  const text = String(entry.prompt || "");
  let score = 0;
  if (STORY_SIGNAL.test(text)) score += 2;
  if (/(場景|現場|那天|明明|卻|最後|一再|對話|吃飯|躺下|補位)/u.test(text)) score += 2;
  if (text.length >= 80) score += 1;
  return score;
}

/** 先選有可視人物與日常矛盾的素材，再以品牌分散；不硬湊不足的素材。 */
export function selectStoryEntries<T extends StoryCandidate>(entries: T[], max = 3): { entry: T; reason: string; technique: string }[] {
  const ranked = entries
    .map((entry, index) => ({ entry, index, score: candidateScore(entry) }))
    .filter((item) => item.score >= 2)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const picked: typeof ranked = [];
  const brands = new Set<string>();
  for (const item of ranked) {
    const brand = String(item.entry.brandId || "");
    if (picked.length >= max) break;
    if (brand && brands.has(brand) && ranked.some((candidate) => candidate.entry.brandId && !brands.has(String(candidate.entry.brandId)))) continue;
    picked.push(item);
    if (brand) brands.add(brand);
  }
  if (picked.length < max) {
    for (const item of ranked) {
      if (picked.length >= max || picked.some((pickedItem) => pickedItem.index === item.index)) continue;
      picked.push(item);
    }
  }
  return picked.map((item, index) => ({
    entry: item.entry,
    reason: `素材含人物或關係，且有可寫成現場的日常矛盾（候選分數 ${item.score}）；本週第 ${index + 1} 篇故事稿。`,
    technique: STORY_TECHNIQUES[index % STORY_TECHNIQUES.length],
  }));
}

export function mergeStoryExperiment(existing: unknown, story: StorySelection | null): Record<string, unknown> {
  const base = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...(existing as Record<string, unknown>) } : {};
  if (story) base.story = { ...story };
  return base;
}

export interface StoryPromptInput {
  brand: string;
  technique: string;
  material: string;
  claim?: string;
  audience?: string;
  brandRules?: string;
  feedback?: string;
  blueprint?: StoryBlueprint;
}

/** 沒有設定模型金鑰的離線預演保底；正式環境有模型時不會走這條。 */
export function buildOfflineStoryDraft(input: { brand: string; material: string }): string {
  const brand = input.brand.toLowerCase();
  if (brand === "nas") {
    return [
      "你把手機扣在桌上，過一下又翻回來",
      "飯桌上的那句話已經過去了，你回到家，外套還掛在門邊，手卻先去摸口袋裡的手機。訊息沒有新增，畫面停在那個下午的對話。你把螢幕按黑，過幾秒又亮起來。",
      "你記得自己拿著七萬多的月薪，記得每一筆工作都做得很用力，也記得那頓飯裡有人順口問起收入。男友笑著帶過，筷子碰到碗邊的聲音很輕，心裡那張看不見的表格卻被你重新打開。",
      "回家後你把包放在椅子上，站著看了很久。那個數字一直在眼前，旁邊還跟著另一句話：如果我再好一點，是不是就會被認真對待。",
      "你沒有立刻哭，也沒有離開。你把手機拿起來，打了一行字，又全部刪掉。手指停在輸入框上，像在等一個人替你填上答案。",
      "真正累的地方，是你把被愛的資格，悄悄放進每一次表現裡。工作做得更多、薪水談得更高、話說得更圓，才准自己坐在那張桌子旁邊。",
      "生命數字可以讓你看見這種設定，也讓你看見自己什麼時候開始把交換當成關係，把做到當成留下的門票。",
      "今晚你可以做一個小動作：把那句讓你反覆想起來的話寫在紙上，下面再寫一句「我想被看見的是什麼」。不用急著回訊息，先聽見自己真正想要的那一件事。",
      "寫完後，把紙折起來，放到手機旁邊。明天再看一次，你會發現那句話碰到的是你一直拿表現換資格的習慣。",
      "手機還在桌上，螢幕沒有亮。這一次，你把手收回來，讓那張紙先替你留住答案。",
      "隔天早上，你先看那張紙，再看手機。昨晚刪掉的那行字沒有回來，紙上的問題留在那裡：你想被看見，還是只想證明自己夠好。",
      "你把問題抄到記事本最上面，今天每一次想用工作換一句肯定時，就停下來看一眼。手邊的事情照做，資格的計算先暫停。",
      "晚餐前，手機又亮了一次。你讀完訊息，先把手機放回桌面，走到窗邊倒一杯水。這個小動作讓你記起，關係不需要每一秒都靠表現維持。",
      "你回到桌邊，紙仍在手機旁邊。那個位置變成一個提醒：有人怎麼看你，和你怎麼把自己放回生活裡，是兩件可以分開的事。",
      "晚上收拾桌面時，你把紙重新攤開，圈住那句「我想被看見的是什麼」。手機就在旁邊，你先替自己寫下一個回答，再去確認訊息。",
      "你把紙夾進記事本，手機留在桌上充電。隔天再遇到那種想用表現換肯定的時刻，你會先想起這個位置，知道自己可以先把手收回來。",
      "手機的螢幕暗著，紙上的字還在。你把兩樣東西並排放好，讓昨晚那個小動作變成今天可以重做的選擇。",
      "你把手機移到桌角，讓紙留在手邊。這個小小的排列，提醒你先照顧自己的位置，再回去面對別人的眼光。",
      "你把這個排列留到明天，讓它成為每天都能看見的提醒。",
    ].join("\n\n");
  }
  if (brand === "i8") {
    return [
      "你又把空下來的班表拿到自己面前",
      "門一開，前台的電話先響，後面的人說今天不能來。你把手上的筆放下，翻出班表，在那個空格旁邊寫上自己的名字。這個動作你已經做得太熟，熟到不用再問誰會接。",
      "創業前，你以為最難的是讓客人走進來。客人真的來了，每一個忙起來的時段都在等你補上一個人。你從櫃台走進現場，走回櫃台，再回頭確認門有沒有關好。",
      "員工離開後，空下來的班最後總會回到你身上。你把外套掛在椅背，拿起對講機，對自己說先把今天做完。晚上回到辦公桌，還有採購、排班和明天的交接等著你。",
      "你看著那張班表，手指沿著一格一格的名字往下滑。每一格都代表一個人的工作，也代表你還沒有把位置、權限和交接方式寫清楚。",
      "最消耗你的，是組織每次遇到空缺，都只能把你推回第一線。你成了最可靠的備援，卻沒有時間把備援設計做好。",
      "把一張紙拿出來，寫下三個最近最常由你補上的動作：接電話、補班、決定客訴。每一個動作旁邊寫上，原本應該由哪個位置負責，以及那個位置需要什麼權限才能做完。",
      "明天再看那張紙，不要先找誰的錯。先看哪一個位置一空下來，整個現場就會把你叫回去。那裡就是組織最需要長出能力的地方。",
      "你把筆放回班表旁邊，沒有再把自己的名字填進下一個空格。先把那個位置的工作、權限和交接寫出來，再決定誰來接。",
      "下午忙起來時，你照舊走到前台，卻先把交接表放在每個人看得到的地方。誰接電話、誰確認庫存、誰處理客訴，都寫成可以交接的動作。",
      "有人問你這樣會不會太慢，你把筆轉了一圈，指向班表上的空格。慢一點把位置說清楚，現場才不用每次都等你回來補上一格。",
      "下班前，你又看見那張表。空格還在，卻已經有了負責人、時間和交接方式。你沒有把自己的名字填上去，先讓系統知道下一步要往哪裡走。",
      "隔天門一開，電話再次響起。你拿起筆，先看交接表，再把工作交給對應的位置。那支筆留在班表旁邊，提醒你經營者的工作是把位置長出來。",
      "你把最後一格補上交接時間，才把班表收進資料夾。",
      "中午前，臨時有人請假，電話又響了一次。你拿起班表，先照著交接流程找到代班的人，再把缺口記在需要補強的位置。現場沒有立刻變得輕鬆，卻多了一條可以走的路。",
      "下午你回到辦公桌，把今天的缺口補進交接表。每一格都寫清楚，下一次誰接手、需要什麼資料、什麼時候回報。你不必把所有答案放在自己的腦子裡。",
      "下班時，那支筆還在班表旁邊。你把筆蓋蓋上，留下一行給明天的人看。組織的能力，就是讓下一個人拿起筆時，知道自己該接哪一格。",
      "你把班表收好，讓那一格的責任留在正確的位置。",
    ].join("\n\n");
  }
  return [
    "燈關了，明天的事卻一件件亮起來",
    "你把燈關掉，躺到床上，腦中先跳出明天要回的信。接著是還沒確認的報告，然後是一句你白天說過、對方卻沒有聽進去的話。身體已經平躺，手還在被子上慢慢收緊。",
    "你翻到左邊，想著只要把那封信回完就好。手機沒有亮，腦子卻替你打開一個又一個視窗。每個視窗都在提醒你，還有一件事沒有被放回原位。",
      "你坐起來喝水，杯子放回床邊，回到枕頭上又想起那份報告。白天一直被推著走，到了夜裡，身體還沒有收到可以停下來的動作。",
    "今晚先拿一張紙，把明天要做的事寫下來。每一件只寫下一個可以開始的動作：打開信、列出報告缺口、約一個確認時間。不要在床上完成它們，先替它們安排位置。",
      "寫到第三行時，那些事情仍在紙上，腦子卻多了一個可以放東西的位置。身體收到清楚的訊號：明天會處理，現在先放下。",
    "你把紙折成兩半，放在床邊的杯子下面。那個杯子原本只是用來喝水，現在也替你壓住一晚的待辦。",
    "關係裡沒聽完的話，明天再找時間說；報告裡沒確認的地方，明天再逐項確認。今晚不需要替明天預演所有結果，只要讓一個動作真的結束。",
    "你重新躺下，手從被子上鬆開。床邊的杯子壓著那張紙，紙上的三行字沒有再追著你跑。",
      "過了一會兒，你又想起那句白天沒被聽見的話。你把它寫在紙的背面，旁邊留一個空格，明天找時間把話說完，不在今晚替對方猜答案。",
      "窗外的聲音慢慢變小，你的手摸到床邊的杯子，確認它還在原來的位置。這個動作讓你回到此刻，沒有再替明天排演所有對話。",
      "早上醒來，紙還在杯子下面。你先把杯子拿開，再看昨晚寫下的三行。每件事都有下一步，心裡那團散開的東西也有了可以回來的地方。",
      "你回覆第一封信，完成後把筆放下，沒有順手打開下一個視窗。白天仍有事情要做，身體已經知道每件事可以一件一件來。",
      "晚上再次關燈時，杯子仍在床邊，紙也還在下面。你讓手停在被子上，等呼吸慢下來，再把燈關掉。這一次，床邊的杯子替你守住了那張紙。",
      "第二天晚上，信件又多了一封，報告也有一個欄位需要確認。你把它們寫到紙上，替每一項留下一個明確的時間，然後把紙放回杯子下面。",
      "你沒有把所有事情一次做完，卻知道每件事都有自己的位置。手摸到杯子時，你想起昨晚的自己曾經在這裡停下來，今天也可以再停一次。",
      "關燈前，你把手機調成靜音，將杯子往床邊推近一點。紙藏在杯子下面，三行字和今天新增的兩行一起躺著，沒有任何一行需要你現在完成。",
      "你躺回枕頭，聽見自己的呼吸慢下來。床邊的杯子仍壓著那張紙，紙上的每一件事都等得到明天，這個位置也再次替你守住了夜晚。",
  ].join("\n\n");
}

export function buildStoryBlueprintPrompt(input: Omit<StoryPromptInput, "blueprint">): string {
  return [
    "【STORY_BLUEPRINT_JSON_V1】你先不要寫正文，只做故事招式藍圖。",
    `品牌：${input.brand}`,
    `素材：${input.material}`,
    `指定招式：${input.technique}`,
    "從十種搞笑手法、八種情感手法或四種結合方式中，選一個最適合這份素材的招式；不要創造新的招式名稱。",
    "回傳一個 JSON 物件：{\"technique\":\"招式名\",\"steps\":[{\"name\":\"步驟\",\"paragraphs\":[段落編號],\"purpose\":\"這一步要完成什麼\"}],\"callback_detail\":\"前段哪一個可見細節會在結尾回扣\"}。",
    "steps 必須列出 3 到 5 步，段落編號從 1 開始；每一步都要對應正文中的段落。只回傳 JSON，不要 Markdown、例句或解說。",
  ].join("\n");
}

export function buildStoryBlueprintAuditPrompt(text: string, blueprint: StoryBlueprint): string {
  return [
    "【STORY_BLUEPRINT_AUDIT_JSON_V1】只檢查正文有沒有照招式藍圖落實，不要改正文。",
    `招式藍圖：${JSON.stringify(blueprint)}`,
    "正文段落編號從 1 開始，標題不算正文段落；回傳的 paragraph 必須使用這個編號。",
    `正文：\n${formatStoryBlueprintAuditText(text)}`,
    "逐步回傳 JSON：{\"steps\":[{\"name\":\"步驟名\",\"paragraph\":1,\"sentence\":\"正文中對應的原句\",\"found\":true}] }。",
    "每一步都要指出實際段落編號與原句；找不到就 paragraph 填 null、sentence 留空、found 填 false。只回傳 JSON，不要解說。",
  ].join("\n");
}

function splitStoryParagraphs(text: string): string[] {
  return String(text || "").split(/\n{2,}/u).map((part) => part.trim()).filter(Boolean);
}

/** 故事藍圖的段落編號只計正文，標題固定不算第 1 段。 */
export function storyBodyParagraphs(text: string): string[] {
  return splitStoryParagraphs(text).slice(1);
}

export function formatStoryBlueprintAuditText(text: string): string {
  const parts = splitStoryParagraphs(text);
  const title = parts[0] || "";
  return [
    `標題（不計入正文段落編號）：${title}`,
    ...parts.slice(1).map((paragraph, index) => `第 ${index + 1} 段：${paragraph}`),
  ].join("\n\n");
}

/** paragraphNumber 與藍圖審查提示一致：第 1 段是標題後的第一段正文。 */
export function replaceStoryParagraph(text: string, paragraphNumber: number, replacement: string): string {
  if (!replacement.trim()) return text;
  const chunks = splitStoryParagraphs(text);
  const index = paragraphNumber;
  if (index < 1 || index >= chunks.length) return text;
  chunks[index] = replacement.trim();
  return chunks.join("\n\n");
}

export function normalizeStoryBlueprintAudit(value: unknown): StoryBlueprintAudit | null {
  const root = value && typeof value === "object" ? value as Record<string, unknown> : null;
  if (!root || !Array.isArray(root.steps)) return null;
  const steps = root.steps.map((item) => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const paragraph = Number(row.paragraph);
    return {
      name: String(row.name || "步驟").trim(),
      paragraph: Number.isFinite(paragraph) && paragraph > 0 ? paragraph : null,
      sentence: String(row.sentence || "").trim(),
      found: row.found === true,
    };
  }).filter((step) => step.name);
  return steps.length ? { steps } : null;
}

export function missingStoryBlueprintSteps(blueprint: StoryBlueprint, audit: StoryBlueprintAudit | null): string[] {
  if (!audit) return blueprint.steps.map((step) => `${step.name}（沒有可核對的段落）`);
  return blueprint.steps
    .filter((step) => {
      const found = audit.steps.find((item) => item.name === step.name);
      return !found || !found.found || !found.paragraph || !found.sentence;
    })
    .map((step) => step.name);
}

/** 只放 skill 的方法與結構，不放來源網址、課程名或完整例句。 */
export function buildStoryCraftPrompt(input: StoryPromptInput): string {
  const feedback = input.feedback ? `\n上次退回意見：${input.feedback}\n` : "";
  const blueprint = input.blueprint
    ? [
        "招式藍圖（正文必須照此寫，不能只把它當說明）：",
        JSON.stringify(input.blueprint),
        "每一步要在對應段落實現；至少一個可見的動作、物件或對話在結尾回扣。",
      ].join("\n")
    : "";
  return [
    "【每週故事稿模式】請把下面素材寫成 Facebook 長文，標題與正文都重新寫。",
    `品牌：${input.brand}`,
    `讀者：${input.audience || "依素材判斷"}`,
    `素材：${input.material}`,
    input.claim ? `核心主張：${input.claim}` : "",
    input.brandRules ? `品牌規則：${input.brandRules}` : "",
    `本篇敘事手法：${input.technique}`,
    blueprint,
    "正文長度：1000 到 1500 字；少於 1000 字視為未完成，請繼續寫滿，但不要灌水或重複。",
    "正文超過 1500 字也視為未完成，請刪掉重複段落，不要靠逐句修正硬塞回字數。",
    "第一段必須含「想像」或直接用「你」把讀者放進正在發生的動作、物件或對話；故事中至少有一個可看見的細節在結尾重新出現並改變意思。",
    "不要寫「不是……是……」「不是因為……是因為……」「不是 A，是 B」；立場直接寫肯定句。",
    "工作方式：先找角色、想要的事、阻力、關係與代價；用可看見的動作、物件、對話呈現，不替讀者解釋感受。",
    "故事曲線：角色與想要 → 阻力 → 嘗試 → 升高 → 選擇 → 變化。",
    "幽默手法只取結構，不照抄任何例句：預期反轉、三段節奏、誇張、身份落差、資訊落差、字面理解、規則過度執行、自嘲、回扣、荒謬推論。",
    "情感手法只取結構，不照抄任何例句：關係與失去、未被看見的付出、太晚才懂、選擇與代價、誤解轉開、持續累積、物件承載、終於被理解。",
    "品牌應用：NAS 從人物行為落差走向自我理解與可做的動作；ABL 保持觀察語氣，不下健康判斷與效果保證；I8 從工作現場矛盾走向結構與改善；Erick 保持個人觀察。",
    "情境一律直接用「你」，或用「想像…／假設你…」帶入；不得出現年份、國家、公司、店名、真實事件口吻，不得編造數字、成效、醫療結果或可辨識個資。脆弱處不當笑點。",
    "全文沿用既有 Facebook 長文的分段、首則留言與品管要求。不要用評論員口吻（我看到的、我會這樣看、我常看到、很多老闆以為、群體泛稱），不解釋框架，不替讀者下結論；段落不要以群體泛稱開頭。",
    "只輸出貼文純文字，不要 Markdown、程式碼或流程說明。",
    feedback,
  ].filter(Boolean).join("\n");
}

/** 明確以想像／假設開頭的段落是虛構情境，F1 不把它當成外部事實。 */
export function filterStoryFictionFacts(sentences: string[], storyMode: boolean): string[] {
  if (!storyMode) return sentences;
  return sentences.filter((sentence) => !/^\s*(想像|假設|假设)/u.test(sentence) && !STORY_ASSUMED_BIRTHDAY.test(sentence));
}

const STORY_COMMENTATOR_VOICE = /我看到的|我會這樣看|我常看到|很多老闆以為|很多人/u;
const STORY_REAL_EVENT_MARKERS = /(?:\d{4}\s*年|日本|美國|中國|英國|倫敦|台北|店名|公司名|連鎖|便當店|真實事件)/u;
const STORY_MEANING_RISKS = ["這些都屬於偶然", "真正刺到她的，是收入這件事本身", "先看，你把不屬於自己的事，也順手接了過來"];
const STORY_ASSUMED_BIRTHDAY = /(?:如果你是|假設生日是|假设生日是)[^。！？\n]{0,24}(?:1[5-9]\d{2}|20\d{2}|21\d{2})\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/u;

function visibleDetail(text: string): boolean {
  return /(?:拿|放|翻|盯|看|走|坐|站|摔|握|推|關|打開|訊息|手機|紙|杯|門|桌|對話|說：「|說「)/u.test(text);
}

function callbackDetail(text: string): boolean {
  const paragraphs = String(text || "").split(/\n+/u).map((part) => part.trim()).filter(Boolean).slice(1);
  if (paragraphs.length < 3) return false;
  const first = paragraphs.slice(0, 3).join(" ");
  const last = paragraphs.slice(-2).join(" ");
  const tokens = first.match(/[\u4e00-\u9fff]{2,6}/gu) || [];
  const ignored = new Set(["可以", "只是", "自己", "現在", "最後", "那個", "這個", "一件事", "你會"]);
  return tokens.some((token) => {
    for (let index = 0; index < token.length - 1; index += 1) {
      const pair = token.slice(index, index + 2);
      if (pair.length === 2 && !ignored.has(pair) && last.includes(pair)) return true;
    }
    return false;
  });
}

/** 故事稿中過度抽象的管理詞只列 minor，並交給逐句修正改成具體場景。 */
export function storyAbstractWordIssues(text: string): string[] {
  const value = String(text || "");
  const hits = STORY_ABSTRACT_TERMS.flatMap((term) => {
    const count = value.split(term).length - 1;
    return count > 0 ? [{ term, count }] : [];
  });
  const total = hits.reduce((sum, item) => sum + item.count, 0);
  return total > 1
    ? [`故事稿抽象詞超過 1 次（${hits.map((item) => `${item.term} ${item.count} 次`).join("、")}），列為 minor 並優先改成可見的動作或物件`]
    : [];
}

/** 故事稿專用硬檢查：不放寬既有品管，長度與虛構情境界線在這裡直接擋下。 */
export function storyHardIssues(text: string, storyMode: boolean): string[] {
  if (!storyMode) return [];
  const value = String(text || "");
  const issues: string[] = [];
  const paragraphs = value.split(/\r?\n/u).map((part) => part.trim()).filter(Boolean);
  const bodyLength = paragraphs.slice(1).join("\n").length;
  if (bodyLength < 1000) issues.push(`故事稿正文不足 1000 字（目前 ${bodyLength} 字）`);
  if (bodyLength > 1500) issues.push(`故事稿正文超過 1500 字（目前 ${bodyLength} 字），請刪除重複段落`);
  const firstBodyParagraph = paragraphs[1] || "";
  if (!/(?:想像|你)/u.test(firstBodyParagraph)) issues.push("故事稿第一段沒有用「想像」或「你」把讀者放進情境");
  const realEvent = value.replace(STORY_ASSUMED_BIRTHDAY, "").match(STORY_REAL_EVENT_MARKERS)?.[0];
  if (realEvent) issues.push(`故事稿含疑似真實事件或可辨識地名／機構「${realEvent}」，情境必須直接用「你」或以「想像／假設」帶入`);
  const commentator = value.match(STORY_COMMENTATOR_VOICE)?.[0];
  if (commentator) issues.push(`故事稿含評論員口吻「${commentator}」，立場要放在場景和白話體悟裡`);
  if (!visibleDetail(value)) issues.push("故事稿缺少可看見的動作、物件或對話");
  if (!callbackDetail(value)) issues.push("故事稿沒有讓前段可見細節在結尾回扣");
  for (const phrase of STORY_MEANING_RISKS) {
    if (value.includes(phrase)) issues.push(`故事稿疑似逐句修正改反原意：「${phrase}」`);
  }
  return issues;
}
