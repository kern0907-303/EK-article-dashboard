import type { ThreadsBrand } from "@/data/skills/threads-method";

// Erick 2026-12-31 決定停止 ABL 自動產稿，要恢復就把 abl 加回來。
export const AUTOMATIC_THREADS_BRANDS = ["nas", "i8"] as const satisfies readonly ThreadsBrand[];

export function isAutomaticThreadsBrand(brand: string): brand is (typeof AUTOMATIC_THREADS_BRANDS)[number] {
  return (AUTOMATIC_THREADS_BRANDS as readonly string[]).includes(brand);
}
