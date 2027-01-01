"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import fixture from "@/data/fixtures/story-preview-2026-12-22.json";

type PreviewResult = {
  job_id: string | null;
  brand_id: string | null;
  provider: string;
  draft_provider?: string;
  rewrite_providers?: string[];
  repair_providers?: string[];
  title?: string;
  text?: string;
  blueprint?: { technique?: string; steps?: Array<{ name: string; paragraphs: number[]; purpose?: string }>; callback_detail?: string } | null;
  chars?: number;
  body_chars?: number;
  comparison_count?: number;
  hard_hits?: string[];
  final_severity?: string;
  rewrite_count?: number;
  guard_hits?: unknown[];
  error?: string;
};

const jsonForEditor = (value: unknown) => JSON.stringify(value, null, 2);

function resultText(result: PreviewResult): string {
  return [
    `${String(result.brand_id || "").toUpperCase()}｜${result.job_id || "無 ID"}`,
    `provider：${result.provider}`,
    `初稿模型：${result.draft_provider || result.provider}；重寫：${(result.rewrite_providers || []).join("/") || "無"}；修句：${(result.repair_providers || []).join("/") || "無"}`,
    `字數：正文 ${result.body_chars ?? "-"}／全文 ${result.chars ?? "-"}`,
    `對比句數：${result.comparison_count ?? "-"}`,
    `severity：${result.final_severity || "-"}`,
    `hard hits：${(result.hard_hits || []).join("；") || "無"}`,
    `招式：${result.blueprint?.technique || "-"}`,
    result.text || `錯誤：${result.error || "未知錯誤"}`,
  ].join("\n\n");
}

export default function StoryPreviewWorkspace() {
  const [input, setInput] = useState(() => jsonForEditor(fixture));
  const [results, setResults] = useState<PreviewResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const allText = useMemo(() => results.map(resultText).join("\n\n" + "=".repeat(60) + "\n\n"), [results]);

  async function runPreview() {
    setBusy(true); setError(""); setNotice(""); setResults([]);
    try {
      const parsed = JSON.parse(input);
      const response = await fetch("/api/auto-pipeline/story-preview", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `預演失敗（${response.status}）`);
      setResults(Array.isArray(data.results) ? data.results : []);
      setNotice(data.success ? "預演完成，未寫入資料表。" : "預演完成，但有文章模型流程失敗，請看各篇錯誤。");
    } catch (err) {
      setError(err instanceof SyntaxError ? "JSON 格式錯誤，請修正後再跑。" : err instanceof Error ? err.message : "預演失敗");
    } finally { setBusy(false); }
  }

  async function copyAll() {
    if (!allText) return;
    await navigator.clipboard.writeText(allText);
    setNotice("已複製全部預演結果。 ");
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm text-fuchsia-300">管理者純預演</p><h1 className="mt-1 text-3xl font-bold">故事稿模型預演</h1><p className="mt-2 text-sm text-slate-400">只呼叫正式模型流程，不建立任務、不排程、不發 Telegram。</p></div>
          <Link className="rounded-lg border border-white/20 px-4 py-2 text-sm hover:bg-white/10" href="/workspace">返回儀表板</Link>
        </div>
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          <label className="text-sm font-semibold" htmlFor="story-preview-input">素材 JSON</label>
          <textarea id="story-preview-input" value={input} onChange={(event) => setInput(event.target.value)} className="mt-3 min-h-[360px] w-full rounded-xl border border-white/10 bg-slate-900 p-4 font-mono text-xs leading-6 text-slate-200 outline-none focus:border-fuchsia-400" spellCheck={false} />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy} onClick={() => void runPreview()} className="min-h-[48px] rounded-lg bg-fuchsia-500 px-6 font-bold text-white disabled:cursor-wait disabled:opacity-50">{busy ? "模型預演中，請稍候…" : "跑預演"}</button>
            <button type="button" disabled={!results.length || busy} onClick={() => void copyAll()} className="min-h-[48px] rounded-lg border border-white/20 px-5 font-semibold disabled:opacity-40">複製全部結果</button>
            {busy && <span className="text-sm text-amber-200">依序處理三篇：藍圖 → 正文 → 硬檢查／審稿 → 修句 → 意思檢查</span>}
          </div>
          {notice && <p className="mt-3 text-sm text-emerald-300">{notice}</p>}
          {error && <p className="mt-3 whitespace-pre-wrap text-sm text-rose-300">{error}</p>}
        </section>
        {results.length > 0 && <section className="mt-6 space-y-5">
          {results.map((result, index) => <article key={`${result.job_id || result.brand_id || "result"}-${index}`} className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
            <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold">{String(result.brand_id || "").toUpperCase()}</h2><span className="rounded-full border border-white/15 px-3 py-1 text-xs">初稿：{result.draft_provider || result.provider}</span><span className="rounded-full border border-white/15 px-3 py-1 text-xs">重寫：{(result.rewrite_providers || []).join("/") || "無"}</span><span className="rounded-full border border-white/15 px-3 py-1 text-xs">修句：{(result.repair_providers || []).join("/") || "無"}</span><span className="rounded-full border border-white/15 px-3 py-1 text-xs">severity：{result.final_severity || "-"}</span></div>
            {result.error ? <p className="mt-4 whitespace-pre-wrap text-rose-300">模型流程失敗：{result.error}</p> : <>
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-4"><div>正文：{result.body_chars} 字</div><div>全文：{result.chars} 字</div><div>對比句：{result.comparison_count}</div><div>重寫：{result.rewrite_count ?? 0} 次</div></div>
              <div className="mt-4 rounded-xl border border-fuchsia-300/20 bg-fuchsia-400/10 p-4"><p className="font-semibold">招式藍圖｜{result.blueprint?.technique || "未回傳"}</p><pre className="mt-3 whitespace-pre-wrap text-xs leading-5 text-fuchsia-100">{JSON.stringify(result.blueprint, null, 2)}</pre></div>
              <div className="mt-4 rounded-xl border border-white/10 bg-slate-900 p-4"><h3 className="font-semibold">標題：{result.title || result.text?.split(/\r?\n/u).find((line) => line.trim()) || "-"}</h3><pre className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-200">{result.text}</pre></div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2"><div><h3 className="font-semibold">hard hits</h3><pre className="mt-2 whitespace-pre-wrap text-xs leading-5 text-amber-200">{(result.hard_hits || []).join("\n") || "無"}</pre></div><div><h3 className="font-semibold">guard hits</h3><pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs leading-5 text-amber-200">{JSON.stringify(result.guard_hits || [], null, 2)}</pre></div></div>
            </>}
          </article>)}
        </section>}
      </div>
    </main>
  );
}
