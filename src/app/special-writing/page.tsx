"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Clipboard, Film, Loader2, RefreshCw, Send, Sparkles } from "lucide-react";
import { BRANDS } from "@/components/BrandSelector";
import { saveWorkspace, subscribeToWorkspace } from "@/lib/storage";
import { fallbackMovieRecommendations, type MovieRecommendation } from "@/features/special-writing/movie-echo/movie-recommender";
import { MOVIE_CARDS_BY_BRAND, findMovieCardForBrand } from "@/features/special-writing/movie-echo/movie-cards";
import { friendlyMovieEchoProblem } from "@/features/special-writing/movie-echo/check";

type Result = {
  text: string; title: string; movieId: string; status: string; draft?: { title: string; body: string; hashtags: string[] }; attemptedCalls?: number;
  program?: { bodyLength: number; hardHits: string[] };
  problems?: Array<{ item: string; sentence: string; fix: string }>;
  steps?: Array<{ step: string; attempt: number; chars: number; problems: Array<unknown>; provider: string }>;
  calls?: Array<{ purpose: string; provider: string; inputTokens: number | null; outputTokens: number | null; estimatedCostUsd: number | null }>;
};

const brandOptions = BRANDS.filter((brand) => ["brand_a_i8", "brand_b_nas", "brand_c_abl"].includes(brand.id));
const keyOf = (id: string) => id.includes("i8") ? "i8" : id.includes("nas") ? "nas" : "abl";
const labelOf = (key: string) => brandOptions.find((brand) => brand.id.includes(`_${key}`))?.name || key.toUpperCase();
const RECENT_KEY = "special-writing-movie-echo-recent";
const DRAFT_KEY = "special-writing-movie-echo-draft";

function savedDraft(): { result: Result; text: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const value = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    return value?.result && typeof value.text === "string" ? value : null;
  } catch { return null; }
}

export default function SpecialWritingPage() {
  const [brandId, setBrandId] = useState("brand_a_i8");
  const brand = keyOf(brandId);
  const [topic, setTopic] = useState("");
  const [recommendations, setRecommendations] = useState<MovieRecommendation[]>([]);
  const [selectedMovieId, setSelectedMovieId] = useState("");
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(saved) ? saved.map(String).slice(0, 12) : [];
    } catch { return []; }
  });
  const [recommendStatus, setRecommendStatus] = useState("");
  const [isWriting, setIsWriting] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [editable, setEditable] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [error, setError] = useState("");
  const [currentCopy, setCurrentCopy] = useState("");

  const allMovies = useMemo(() => [...(MOVIE_CARDS_BY_BRAND[brand as keyof typeof MOVIE_CARDS_BY_BRAND] || [])], [brand]);
  const selectedMovie = findMovieCardForBrand(selectedMovieId, brand);

  useEffect(() => subscribeToWorkspace(brandId, (workspace) => setCurrentCopy(workspace?.social_copy || "")), [brandId]);
  useEffect(() => {
    const saved = savedDraft();
    if (!saved) return;
    window.setTimeout(() => {
      setSelectedMovieId(saved.result.movieId);
      setResult(saved.result);
      setEditable(saved.text);
    }, 0);
  }, []);

  const recommend = async () => {
    setRecommendStatus("正在挑選適合的電影…");
    setError("");
    try {
      const response = await fetch("/api/special-writing/movie-recommend", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ brand, topic, recentIds }) });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.recommendations)) throw new Error("recommendation_failed");
      setRecommendations(data.recommendations);
      setSelectedMovieId(data.recommendations[0]?.movie?.id || "");
      setRecommendStatus(data.fallback ? "這次沒有依題目挑，請自己選。最近用過的會排在後面。" : "已依題目列出 3 部，最近用過的會排在後面。");
    } catch {
      const local = fallbackMovieRecommendations({ brand, topic, recentIds });
      setRecommendations(local);
      setSelectedMovieId(local[0]?.movie.id || "");
      setRecommendStatus(local.length ? "這次沒有依題目挑，請自己選。推薦服務暫時不可用。" : "這個品牌目前沒有可選的電影。");
    }
  };

  const runWriting = async () => {
    if (!selectedMovie) { setError("請先選一部電影。"); return; }
    setIsWriting(true); setError(""); setResult(null); setEditable(""); setIsDirty(false);
    setProgress("正在寫初稿…");
    let phase = 0;
    const progressTimer = window.setInterval(() => {
      phase += 1;
      setProgress(phase === 1 ? "初稿寫好了，正在檢查…" : "正在改第 1 次…");
    }, 2500);
    try {
      const response = await fetch("/api/special-writing/movie-echo", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ brand, topic, movieId: selectedMovie.id }) });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "文章沒有完成");
      setProgress(data.status === "檢查沒有完成" ? "檢查沒有完成" : "檢查完成");
      setResult(data); setEditable(data.text || ""); setIsDirty(false);
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ result: data, text: data.text || "" }));
      const next = [selectedMovie.id, ...recentIds.filter((id) => id !== selectedMovie.id)].slice(0, 12);
      setRecentIds(next); localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch (e) { setError(e instanceof Error ? e.message : "文章沒有完成"); setProgress(""); }
    finally { window.clearInterval(progressTimer); setIsWriting(false); }
  };

  const recheck = async () => {
    if (!selectedMovie || !editable.trim()) return;
    setProgress("正在重新檢查…"); setError("");
    try {
      const response = await fetch("/api/special-writing/movie-echo", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action: "recheck", brand, topic, movieId: selectedMovie.id, text: editable }) });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "重新檢查失敗");
      setResult((old) => old ? { ...old, ...data, text: editable } : data);
      setIsDirty(false); setProgress("重新檢查完成");
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ result: { ...(result || data), ...data, text: editable }, text: editable }));
    } catch (e) { setError(e instanceof Error ? e.message : "重新檢查失敗"); }
  };

  const sendToWorkspace = async () => {
    if (!editable.trim()) return;
    if (currentCopy.trim() && !window.confirm("這個品牌工作台已有社群文案，要蓋掉嗎？")) return;
    await saveWorkspace(brandId, { active_platform: "facebook", social_copy: editable }, { generated: true });
    window.location.href = `/?brand=${encodeURIComponent(brandId)}`;
  };

  const copyAll = async () => {
    await navigator.clipboard.writeText(editable);
    setProgress("已複製全文");
  };

  return (
    <main className="min-h-dvh bg-slate-950 text-slate-100 px-4 py-5 sm:px-8 lg:px-14">
      <div className="mx-auto max-w-6xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3"><Film className="h-6 w-6 text-fuchsia-300" /><div><h1 className="text-xl font-extrabold">特殊寫法</h1><p className="text-xs text-slate-400">目前只有：電影呼應</p></div></div>
          <Link href="/" className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-900"><ArrowLeft className="h-4 w-4" />回工作台</Link>
        </header>
        <section className="grid gap-5 lg:grid-cols-[360px_1fr]">
          <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center gap-2 text-fuchsia-200"><Sparkles className="h-4 w-4" /><h2 className="font-bold">電影呼應</h2></div>
            <label className="block text-sm text-slate-300">品牌<select value={brandId} onChange={(e) => { setBrandId(e.target.value); setRecommendations([]); setSelectedMovieId(""); }} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"><option value="brand_a_i8">初八企業顧問</option><option value="brand_b_nas">平衡空間</option><option value="brand_c_abl">艾伯林量子調頻</option></select></label>
            <label className="block text-sm text-slate-300">題目<textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={4} placeholder="把這篇要談的事貼在這裡" className="mt-1 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm leading-6 outline-none focus:border-fuchsia-400" /></label>
            <button disabled={!topic.trim()} onClick={recommend} className="w-full rounded-lg border border-fuchsia-400/40 bg-fuchsia-400/10 px-3 py-2 text-sm font-bold text-fuchsia-200 disabled:cursor-not-allowed disabled:opacity-40">推薦 3 部電影</button>
            {recommendStatus && <p className="text-xs text-slate-400">{recommendStatus}</p>}
            <label className="block text-sm text-slate-300">改選其他電影<select value={selectedMovieId} onChange={(e) => setSelectedMovieId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"><option value="">請選擇</option>{allMovies.map((movie) => <option key={movie.id} value={movie.id}>{movie.title}{recentIds.includes(movie.id) ? "（最近用過）" : ""}</option>)}</select></label>
            <div className="space-y-2">{recommendations.map((item) => <button key={item.movie.id} onClick={() => setSelectedMovieId(item.movie.id)} className={`w-full rounded-lg border p-3 text-left ${selectedMovieId === item.movie.id ? "border-fuchsia-300 bg-fuchsia-400/10" : "border-slate-700 bg-slate-950/50"}`}><div className="flex items-center justify-between gap-2 font-semibold"><span>{item.movie.title}</span>{item.recentlyUsed && <span className="text-[10px] text-amber-300">最近用過</span>}</div><p className="mt-1 text-xs text-slate-400">物件：{item.movie.object}</p><p className="mt-1 text-xs text-slate-500">{item.reason}</p>{!item.movie.roleNamesVerified && <p className="mt-1 text-xs text-amber-300">角色譯名請自己再看一眼</p>}</button>)}</div>
            <button disabled={isWriting || !selectedMovie || !topic.trim()} onClick={runWriting} className="flex w-full items-center justify-center gap-2 rounded-lg bg-fuchsia-500 px-3 py-2.5 text-sm font-extrabold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40">{isWriting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{isWriting ? "寫作中…" : "寫文章"}</button>
            {progress && <p className="text-center text-xs text-emerald-300">{progress}</p>}
            {error && <p className="rounded-lg border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
          </div>
          <div className="min-h-[560px] rounded-2xl border border-slate-800 bg-slate-900/40 p-5">
            {!result ? <div className="flex h-full min-h-[520px] items-center justify-center text-center text-slate-500"><div><Film className="mx-auto mb-3 h-10 w-10 opacity-50" /><p>選品牌、貼題目，再挑一部電影。</p><p className="mt-1 text-xs">寫好後可以直接修改或送到原本的工作台。</p></div></div> : <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-bold">{result.title || "電影呼應文章"}</h2><p className="text-xs text-slate-400">{labelOf(brand)} ・ {selectedMovie?.title} ・ {result.program?.bodyLength || 0} 字</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${result.status === "pass" ? "bg-emerald-400/15 text-emerald-300" : result.status === "檢查沒有完成" ? "bg-amber-400/15 text-amber-300" : "bg-red-400/15 text-red-300"}`}>{result.status === "檢查沒有完成" ? "檢查沒有完成" : result.status === "pass" ? "檢查通過" : "有待修正"}</span></div><textarea value={editable} onChange={(e) => { setEditable(e.target.value); setIsDirty(true); }} rows={27} className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm leading-7 text-slate-100 outline-none focus:border-fuchsia-400" />{isDirty && <div className="flex items-center justify-between rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200"><span>改過了，還沒重新檢查</span><button onClick={recheck} className="rounded border border-amber-300/50 px-2 py-1">重新檢查</button></div>}{result.problems?.length ? <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4"><h3 className="font-bold text-amber-200">還有待修正的地方</h3><ul className="mt-2 space-y-2 text-sm text-amber-100">{result.problems.map((item, index) => <li key={`${item.item}-${item.sentence}-${index}`}><strong>{friendlyMovieEchoProblem(item.item)}</strong>{item.sentence && <div className="mt-1 text-xs text-amber-50/80">原句：{item.sentence}</div>}<div className="text-xs text-amber-50/80">建議：{item.fix}</div></li>)}</ul></div> : <p className="flex items-center gap-2 text-sm text-emerald-300"><Check className="h-4 w-4" />目前沒有程式檢查問題</p>}<div className="flex flex-wrap gap-2"><button onClick={runWriting} disabled={isWriting} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40"><RefreshCw className="h-4 w-4" />再寫一次</button><button onClick={copyAll} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800"><Clipboard className="h-4 w-4" />複製全文</button><button onClick={sendToWorkspace} className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-400"><Send className="h-4 w-4" />送到工作台</button></div></div>}
          </div>
        </section>
      </div>
    </main>
  );
}
