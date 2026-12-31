const DAY_MS = 24 * 60 * 60 * 1000;
const THREADS_TIMES = { abl: "20:10", i8: "06:10", nas: "06:10" } as const;

export const DELIVERY_RETRY_EXHAUSTED_MARKER = "通知重送已達三晚上限";
export const DELIVERY_RETRY_ATTEMPT_MARKER = "通知沒送到，這篇先不發，明晚重送";
export const DELIVERY_UNKNOWN_MARKER = "通知結果不明，不自動重送";
export const DELIVERY_SYSTEM_HOLD_MARKER = "系統保留排程等待通知";

export function deliveryRetryCount(errorReason: unknown): number {
  const match = String(errorReason || "").match(/通知重送第(\d+)晚失敗/u);
  return match ? Math.max(0, Number(match[1]) || 0) : (deliveryRetryExhausted(errorReason) ? 3 : 0);
}

export function deliveryRetryExhausted(errorReason: unknown): boolean {
  const text = String(errorReason || "");
  return text.includes(DELIVERY_RETRY_EXHAUSTED_MARKER) || deliveryRetryCountFromText(text) >= 3;
}

function deliveryRetryCountFromText(text: string): number {
  const match = text.match(/通知重送第(\d+)晚失敗/u);
  return match ? Math.max(0, Number(match[1]) || 0) : 0;
}

export function deliveryRetrySuppressed(errorReason: unknown): boolean {
  return String(errorReason || "").includes(DELIVERY_UNKNOWN_MARKER);
}

export function deliveryRetryEligible(errorReason: unknown): boolean {
  const text = String(errorReason || "");
  return (text.includes(DELIVERY_SYSTEM_HOLD_MARKER) || text.includes(DELIVERY_RETRY_ATTEMPT_MARKER) || text.includes(DELIVERY_UNKNOWN_MARKER))
    && !deliveryRetryExhausted(text);
}

function taipeiDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function nextTaipeiDate(date: Date): string {
  const [year, month, day] = taipeiDate(date).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day) + DAY_MS).toISOString().slice(0, 10);
}

export function nextThreadsNotificationSlot(
  brand: keyof typeof THREADS_TIMES,
  now: Date,
  occupiedDates: readonly string[],
  maxDays = 30,
): { date: string; scheduledAt: string } | null {
  const occupied = new Set(occupiedDates);
  let date = nextTaipeiDate(now);
  for (let offset = 0; offset < maxDays; offset += 1) {
    if (!occupied.has(date)) return { date, scheduledAt: new Date(`${date}T${THREADS_TIMES[brand]}:00+08:00`).toISOString() };
    const [year, month, day] = date.split("-").map(Number);
    date = new Date(Date.UTC(year, month - 1, day) + DAY_MS).toISOString().slice(0, 10);
  }
  return null;
}
