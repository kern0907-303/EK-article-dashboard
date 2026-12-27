export const OPENING_ARMS = {
  reader_words: {
    label: "讀者自己的話",
    rule: "第一句寫讀者心裡或嘴上真的會說的一句話，用讀者的「我」來說，口語、可以不完整。不加引號，不交代是誰說的，不寫成「你常說」。第二段再用「你」接住他。這句話從題目的處境長出來，不照抄原文，也不說成客戶說過的話。",
    examples: ["我知道，但就是做不到。", "算了，我自己來比較快。"],
  },
  scene: {
    label: "具體場景或小故事",
    rule: "第一句寫正在發生的一個畫面：有時間或地點，有一個看得見的動作，現在式，主角是「你」。不下判斷，不先講感受，不用「有一次」「有個人」轉述。",
    examples: ["晚上十一點，你又把那封訊息打開看了一次。", "會議結束，你留下來自己把表格改完。"],
  },
  question: {
    label: "直接提一個問題",
    rule: "第一句直接問讀者此刻心裡正在想的一個問題，以「？」結尾。不能是一秒就能回答是或否的問題，不用「你有沒有」「你是不是」「你是否」「有沒有過」開頭，也不出二選一的考題。第二段馬上給回答。結尾如果也有問句，不重複第一句問的事。",
    examples: ["為什麼休息了一整天，還是覺得累？", "同一件事講了又講，為什麼還是會錯？"],
  },
} as const;
export type OpeningArm = keyof typeof OPENING_ARMS;
export function isOpeningArm(value: unknown): value is OpeningArm {
  return typeof value === "string" && Object.hasOwn(OPENING_ARMS, value);
}
export function firstOpeningLine(text: string): string {
  return String(text || "").trim().split(/\n/u)[0].trim();
}
export function openingLineIssue(text: string, arm: OpeningArm): string | null {
  const line = firstOpeningLine(text);
  if (!line || Object.values(OPENING_ARMS).some((a) => a.examples.some((e) => e === line))) return "開頭不可照抄參考句";
  if (arm === "question" && (!line.endsWith("？") || /^(你有沒有|你是不是|你是否|有沒有過)/u.test(line))) return "開頭問題不符合所選寫法";
  if (arm === "reader_words" && (line.endsWith("？") || /[「」『』“”"]/u.test(line) || line.startsWith("你"))) return "開頭讀者用語不符合所選寫法";
  if (arm === "scene" && (line.endsWith("？") || /^(有一次|有個)/u.test(line))) return "開頭場景不符合所選寫法";
  return null;
}
export const openingLabel = (arm: string): string => isOpeningArm(arm) ? OPENING_ARMS[arm].label : "未知寫法";
export function selectOpeningArm(a: string, b: string, rows: Array<{ arm?: string | null; status: string; excluded?: boolean; time?: string }>): string {
  const active = rows.filter(r => !r.excluded && ["pending", "sending", "sent"].includes(r.status));
  const na = active.filter(r => r.arm === a).length, nb = active.filter(r => r.arm === b).length;
  if (na !== nb) return na < nb ? a : b;
  const last = [...active].sort((x,y) => String(y.time || "").localeCompare(String(x.time || "")))[0];
  return !last || last.arm === b ? a : b;
}
export function eligibleOpeningPost(content: string, meta: { arm?: string; opening_line_text?: string; experiment_excluded?: boolean; revised_from_feedback?: boolean }): boolean {
  if (meta.experiment_excluded || !isOpeningArm(meta.arm) || !meta.opening_line_text) return false;
  const line = firstOpeningLine(content);
  if (meta.revised_from_feedback) return !openingLineIssue(content, meta.arm);
  return line === meta.opening_line_text && !openingLineIssue(content, meta.arm);
}
