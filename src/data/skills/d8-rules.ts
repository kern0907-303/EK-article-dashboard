/** D8 電影呼應的共用規則。非 D8 文章不得自行保留這句聲明。 */
export const D8_FICTION_DISCLAIMER = "以上故事純屬虛構，如有雷同，純屬巧合。";
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function isExactFinalD8Disclaimer(text: string): boolean {
  const lines = String(text || "").split(/\r?\n/);
  let i = lines.length - 1;
  while (i >= 0 && !lines[i].trim()) i -= 1;
  return i >= 0 && lines[i].trim() === D8_FICTION_DISCLAIMER;
}

export function appendD8Disclaimer(text: string): string {
  const body = String(text || "").trim();
  if (isExactFinalD8Disclaimer(body)) return body;
  const withoutTrailing = body.replace(new RegExp(`(?:^|\\n)${escapeRegExp(D8_FICTION_DISCLAIMER)}\\s*$`, "u"), "").trim();
  return withoutTrailing ? `${withoutTrailing}\n\n${D8_FICTION_DISCLAIMER}` : D8_FICTION_DISCLAIMER;
}

export function stripNonFinalD8Disclaimer(text: string): string {
  const lines = String(text || "").split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 1;
  return lines.filter((line, index) => index === last || line.trim() !== D8_FICTION_DISCLAIMER).join("\n");
}

export function removeFinalD8Disclaimer(text: string): string {
  const lines = String(text || "").split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 1;
  if (last >= 0 && lines[last].trim() === D8_FICTION_DISCLAIMER) lines.splice(last, 1);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
