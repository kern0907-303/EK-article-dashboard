import type { WechatBrief } from "@/lib/wechat-server";

export type ParsedWechatSeriesRow = WechatBrief & { series: string; series_no: number };

function splitColumns(line: string): string[] {
  const tabbed = line.split("\t").map((item) => item.trim());
  if (tabbed.length >= 5) return tabbed.slice(0, 5);
  return line.trim().split(/\s{2,}/u).map((item) => item.trim()).slice(0, 5);
}

function parseUnit(line: string): { title: string; question: string } | null {
  const match = line.trim().match(/^第\s*([一二三四五六七八九十0-9]+)\s*[單单]元\s*[：:]?\s*(.*)$/u);
  if (!match) return null;
  const rest = match[2].trim();
  const rawQuestion = rest.match(/[（(]回答(.+?)[）)]/u)?.[1] || "";
  const question = rawQuestion.replace(/^[「『]/u, "").replace(/[」』]$/u, "").trim();
  const title = rest.replace(/[（(]回答.+?[）)]/u, "").trim();
  return { title, question };
}

function isHeader(columns: string[]): boolean {
  return columns.length >= 2 && (columns[0] === "#" || (!/^\d+$/u.test(columns[0] || "") && /標題|标题/u.test(columns[1] || "")));
}

export function parseWechatSeriesText(text: string, series: string): ParsedWechatSeriesRow[] {
  const output: ParsedWechatSeriesRow[] = [];
  let unitTitle = "";
  let unitQuestion = "";
  for (const rawLine of String(text || "").split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const unit = parseUnit(line);
    if (unit) { unitTitle = unit.title; unitQuestion = unit.question; continue; }
    const columns = splitColumns(rawLine);
    if (isHeader(columns)) continue;
    const number = Number.parseInt(columns[0] || "", 10);
    if (!Number.isInteger(number) || columns.length < 5) continue;
    const [, title, readerQuestion, physics, psychology] = columns;
    output.push({ series: series.trim(), series_no: number, title, readerQuestion, physics, psychology, unitTitle, unitQuestion });
  }
  return output;
}

export function validateWechatSeriesRows(rows: unknown): ParsedWechatSeriesRow[] {
  if (!Array.isArray(rows) || !rows.length) throw new Error("系列表没有可建立的文章");
  return rows.map((item, index) => {
    if (!item || typeof item !== "object") throw new Error(`第 ${index + 1} 篇资料格式无效`);
    const row = item as Record<string, unknown>;
    const fields = ["series", "title", "readerQuestion", "physics", "psychology"] as const;
    if (fields.some((field) => typeof row[field] !== "string" || !String(row[field]).trim())) throw new Error(`第 ${index + 1} 篇四栏资料不完整`);
    for (const field of ["unitTitle", "unitQuestion"] as const) if (typeof row[field] !== "string") throw new Error(`第 ${index + 1} 篇单元资料格式无效`);
    const seriesNo = Number(row.series_no);
    if (!Number.isInteger(seriesNo) || seriesNo < 1) throw new Error(`第 ${index + 1} 篇编号无效`);
    if ([...String(row.title)].length > 32) throw new Error(`第 ${index + 1} 篇标题超过 32 字`);
    return { series: String(row.series).trim(), series_no: seriesNo, title: String(row.title), readerQuestion: String(row.readerQuestion), physics: String(row.physics), psychology: String(row.psychology), unitTitle: String(row.unitTitle), unitQuestion: String(row.unitQuestion) };
  });
}

