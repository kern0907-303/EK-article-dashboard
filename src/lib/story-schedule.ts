export const STORY_SLOTS = ["12:10", "20:10"] as const;

export interface StoryOccupiedSlot { brandId: string; scheduledAt: string }

function taipeiParts(value: Date): { date: string; weekday: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: `${get("year")}-${get("month")}-${get("day")}`, weekday: weekdays[get("weekday")] ?? 0, hour: Number(get("hour")), minute: Number(get("minute")) };
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days, 12));
  return value.toISOString().slice(0, 10);
}

function localTaipeiIso(date: string, time: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute)).toISOString();
}

function slotKey(brandId: string, iso: string): string {
  const parts = taipeiParts(new Date(iso));
  return `${brandId}|${parts.date}|${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

/** 只在本週日以前找空位，時間固定沿用現有 FB 兩個時段。 */
export function nextStoryScheduleSlot(input: { brandId: string; originalScheduledAt?: string | null; now?: string | Date; occupied?: StoryOccupiedSlot[] }): string | null {
  const now = input.now ? new Date(input.now) : new Date();
  if (!Number.isFinite(now.getTime())) return null;
  const today = taipeiParts(now);
  const weekEnd = addDays(today.date, today.weekday === 0 ? 0 : 7 - today.weekday);
  const original = input.originalScheduledAt && Number.isFinite(new Date(input.originalScheduledAt).getTime()) ? taipeiParts(new Date(input.originalScheduledAt)).date : today.date;
  const start = original > today.date ? original : today.date;
  const minimum = now.getTime() + 30 * 60 * 1000;
  const occupied = new Set((input.occupied || []).map((row) => slotKey(row.brandId, row.scheduledAt)));
  for (let offset = 0; ; offset += 1) {
    const date = addDays(start, offset);
    if (date > weekEnd) break;
    for (const time of STORY_SLOTS) {
      const candidate = localTaipeiIso(date, time);
      if (new Date(candidate).getTime() <= minimum) continue;
      if (!occupied.has(`${input.brandId}|${date}|${time}`)) return candidate;
    }
  }
  return null;
}
