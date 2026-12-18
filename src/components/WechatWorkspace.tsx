"use client";

import React, { useEffect, useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import SchedulePicker from "@/components/SchedulePicker";
import { renderWechatHtml, type WechatBlock } from "@/lib/wechat-render";
import { buildWechatCopyHtml, buildWechatCopyText, checkWechatCopyGuard, getWechatImageDownloads } from "@/lib/wechat-copy";
import type { WechatGuardHit } from "@/lib/wechat-guard";
import { parseWechatSeriesText, type ParsedWechatSeriesRow } from "@/lib/wechat-series";

type Article = {
  id: string; topic: string; title: string; digest: string; body: WechatBlock[]; cover_url: string | null; cover_prompt: string | null;
  planned_at: string | null; status: "draft" | "sending" | "in_draft_box" | "failed" | "unknown"; guard_result: { passed?: boolean; blockers?: Array<{ field: string; word: string; sentence: string; blockIndex?: number }>; override?: { at: string; words: string[] } } | null;
  draft_media_id: string | null; last_error: string | null; updated_at: string;
  brief: { title: string; readerQuestion: string; physics: string; psychology: string; unitTitle: string; unitQuestion: string } | null;
  series: string | null; series_no: number | null; original_body: WechatBlock[] | null;
  review_changes: Array<{ original: string; revised: string; reason: string }>; review_status: "成功" | "失敗" | "無效" | null; review_error: string | null;
};

const PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const statusText: Record<Article["status"], string> = { draft: "编辑中", sending: "送出中", in_draft_box: "已进草稿箱", failed: "失败", unknown: "结果不明" };

async function callApi<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...init, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "请求失败") as Error & { data?: unknown };
    error.data = data;
    throw error;
  }
  return data as T;
}

const GUARD_FIELD_LABEL: Record<string, string> = { title: "标题", digest: "摘要", body: "正文", image_alt: "图片说明", format: "格式" };

function highlightGuardText(text: string, words: string[]): React.ReactNode {
  if (!words.length) return text;
  const lower = text.toLocaleLowerCase();
  const candidates = words.filter(Boolean).sort((a, b) => b.length - a.length).map((word) => word.toLocaleLowerCase());
  const result: React.ReactNode[] = [];
  let cursor = 0;
  let partIndex = 0;
  while (cursor < text.length) {
    let foundAt = -1;
    let foundLength = 0;
    for (const word of candidates) {
      const index = lower.indexOf(word, cursor);
      if (index >= 0 && (foundAt < 0 || index < foundAt || (index === foundAt && word.length > foundLength))) { foundAt = index; foundLength = word.length; }
    }
    if (foundAt < 0) { result.push(<React.Fragment key={`tail-${partIndex++}`}>{text.slice(cursor)}</React.Fragment>); break; }
    if (foundAt > cursor) result.push(<React.Fragment key={`text-${partIndex++}`}>{text.slice(cursor, foundAt)}</React.Fragment>);
    const matched = text.slice(foundAt, foundAt + foundLength);
    result.push(<mark key={`hit-${partIndex++}`} className="bg-rose-500/50 text-rose-100 underline decoration-2 underline-offset-2">{matched}</mark>);
    cursor = foundAt + foundLength;
  }
  return result;
}

function localInputValue(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

export default function WechatWorkspace() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [topic, setTopic] = useState("");
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState<"generate" | "save" | "send" | "image" | "" | "unknown">("");
  const [step, setStep] = useState("");
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [tab, setTab] = useState<"article" | "edit" | "preview">("article");
  const [dirty, setDirty] = useState(false);
  const [draftMissing, setDraftMissing] = useState(false);
  const [titleVisible, setTitleVisible] = useState("");
  const [copyBusy, setCopyBusy] = useState<"title" | "digest" | "body" | "images" | "">("");
  const [copyGuardHits, setCopyGuardHits] = useState<WechatGuardHit[]>([]);
  const [seriesImportOpen, setSeriesImportOpen] = useState(false);
  const [seriesName, setSeriesName] = useState("");
  const [seriesText, setSeriesText] = useState("");
  const [seriesPreview, setSeriesPreview] = useState<ParsedWechatSeriesRow[]>([]);
  const [seriesBusy, setSeriesBusy] = useState(false);
  const [focusedGuardKey, setFocusedGuardKey] = useState("");

  const selected = articles.find((article) => article.id === selectedId) || null;
  const guardHits = selected?.guard_result?.blockers || [];
  const displayArticles = useMemo(() => [...articles].sort((a, b) => {
    if (a.series && b.series && a.series === b.series && a.series_no !== null && b.series_no !== null) return a.series_no - b.series_no;
    if (a.series && !b.series) return -1;
    if (!a.series && b.series) return 1;
    return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
  }), [articles]);
  const sameMonthCount = (() => {
    if (!selected?.planned_at) return 0;
    const target = new Date(selected.planned_at);
    return articles.filter((item) => { if (!item.planned_at) return false; const d = new Date(item.planned_at); return d.getFullYear() === target.getFullYear() && d.getMonth() === target.getMonth(); }).length;
  })();

  useEffect(() => {
    void Promise.all([
      callApi<{ success: boolean; articles: Article[] }>("/api/wechat/articles"),
      callApi<{ configured: boolean }>("/api/wechat/status"),
    ]).then(([list, status]) => { setArticles(list.articles || []); setSelectedId(list.articles?.[0]?.id || ""); setConfigured(status.configured); }).catch((error) => setNotice({ kind: "error", text: error instanceof Error ? error.message : "读取失败" }));
  }, []);

  useEffect(() => {
    const text = "和频共振服务号";
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { const immediate = window.setTimeout(() => setTitleVisible(text), 0); return () => window.clearTimeout(immediate); }
    let index = 0;
    const timer = window.setInterval(() => { index += 1; setTitleVisible(text.slice(0, index)); if (index >= text.length) window.clearInterval(timer); }, 75);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", handler); return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const replaceArticle = (article: Article | null) => { if (!article) return; setArticles((items) => items.some((item) => item.id === article.id) ? items.map((item) => item.id === article.id ? article : item) : [article, ...items]); setSelectedId(article.id); };

  const focusGuardHit = (hit: { field: string; blockIndex?: number; word: string }) => {
    const targetId = hit.field === "title" ? "wechat-title" : hit.field === "digest" ? "wechat-digest" : hit.field === "body" || hit.field === "image_alt" ? `wechat-block-${hit.blockIndex ?? 0}` : "wechat-title";
    const target = document.getElementById(targetId);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    const key = `${hit.field}-${hit.blockIndex ?? ""}-${hit.word}`;
    setFocusedGuardKey(key);
    window.setTimeout(() => setFocusedGuardKey((current) => current === key ? "" : current), 2200);
  };

  const refreshGuard = async (articleId: string): Promise<Article | null> => {
    try {
      const result = await callApi<{ article: Article }>("/api/wechat/guard", { method: "POST", body: JSON.stringify({ id: articleId }) });
      replaceArticle(result.article);
      return result.article;
    } catch (error) {
      const data = (error as Error & { data?: { article?: Article; guard?: Article["guard_result"] } }).data;
      if (data?.article) replaceArticle(data.article);
      return data?.article || null;
    }
  };

  const createArticle = async () => {
    if (!topic.trim()) { setNotice({ kind: "error", text: "请先输入题目" }); return null; }
    const result = await callApi<{ article: Article }>("/api/wechat/articles", { method: "POST", body: JSON.stringify({ topic }) });
    replaceArticle(result.article); setTopic(""); return result.article;
  };

  const previewSeries = () => {
    try {
      const parsed = parseWechatSeriesText(seriesText, seriesName);
      if (!seriesName.trim() || !parsed.length) throw new Error("请先输入系列名称，并贴上至少一篇有效资料");
      setSeriesPreview(parsed); setNotice({ kind: "info", text: `已解析 ${parsed.length} 篇，请确认四栏内容后建立。` });
    } catch (error) { setSeriesPreview([]); setNotice({ kind: "error", text: error instanceof Error ? error.message : "系列表解析失败" }); }
  };

  const createSeries = async () => {
    if (!seriesPreview.length) return;
    setSeriesBusy(true);
    try {
      const result = await callApi<{ created: Article[]; skipped: number }>("/api/wechat/series", { method: "POST", body: JSON.stringify({ rows: seriesPreview }) });
      setArticles((items) => [...result.created, ...items]);
      if (result.created[0]) setSelectedId(result.created[0].id);
      setSeriesPreview([]); setSeriesText(""); setSeriesImportOpen(false);
      setNotice({ kind: "ok", text: `已建立 ${result.created.length} 篇，跳过重复 ${result.skipped} 篇。` });
    } catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "建立系列文章失败" }); }
    finally { setSeriesBusy(false); }
  };

  const generate = async () => {
    setBusy("generate"); setNotice(null); setStep("文章");
    try {
      const base = topic.trim() ? await createArticle() : selected;
      if (!base) return;
      const generated = await callApi<{ article: Article }>("/api/wechat/generate", { method: "POST", body: JSON.stringify({ id: base.id, topic: topic.trim() || base.topic }) });
      replaceArticle(generated.article); setStep("封面"); setBusy("image");
      let current = generated.article;
      const cover = await callApi<{ article: Article }>("/api/wechat/image", { method: "POST", body: JSON.stringify({ id: current.id, kind: "cover", prompt: current.cover_prompt }) });
      current = cover.article; replaceArticle(current);
      const imageIndexes = current.body.map((block, index) => block.type === "image" ? index : -1).filter((index) => index >= 0);
      for (let i = 0; i < imageIndexes.length; i += 1) { setStep(`图 ${i + 1}`); const result = await callApi<{ article: Article }>("/api/wechat/image", { method: "POST", body: JSON.stringify({ id: current.id, kind: "body", blockIndex: imageIndexes[i], prompt: (current.body[imageIndexes[i]] as Extract<WechatBlock, { type: "image" }>).prompt }) }); current = result.article; replaceArticle(current); }
      setStep("检查"); setNotice({ kind: "ok", text: "文章和图片已完成，可以编辑或预览。" }); setDirty(false); setTab("edit");
    } catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "生成失败，已保留已完成内容" }); }
    finally { setBusy(""); setStep(""); }
  };

  const save = async (next: Partial<Article> = {}) => {
    if (!selected) return;
    setBusy("save");
    try { const result = await callApi<{ article: Article }>("/api/wechat/articles", { method: "PATCH", body: JSON.stringify({ id: selected.id, ...next, ...(selected.status === "in_draft_box" ? { status: "draft" } : {}) }) }); replaceArticle(result.article); setDirty(false); await refreshGuard(result.article.id); setNotice({ kind: "ok", text: "已保存，并重新检查文字红线。" }); }
    catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "保存失败" }); }
    finally { setBusy(""); }
  };

  const change = (patch: Partial<Article>) => { if (!selected) return; replaceArticle({ ...selected, ...patch }); setDirty(true); };
  const persistCurrent = async (): Promise<Article | null> => {
    if (!selected) return null;
    if (!dirty) return selected;
    const result = await callApi<{ article: Article }>("/api/wechat/articles", { method: "PATCH", body: JSON.stringify({ id: selected.id, title: selected.title, digest: selected.digest, body: selected.body, brief: selected.brief, cover_prompt: selected.cover_prompt, planned_at: selected.planned_at, ...(selected.status === "in_draft_box" ? { status: "draft" } : {}) }) });
    replaceArticle(result.article); setDirty(false); return result.article;
  };
  const changeBlock = (index: number, patch: Partial<WechatBlock>) => { if (!selected) return; change({ body: selected.body.map((block, itemIndex) => itemIndex === index ? ({ ...block, ...patch } as WechatBlock) : block) }); };
  const addBlock = (type: WechatBlock["type"]) => { if (!selected) return; const block: WechatBlock = type === "image" ? { type, url: "", alt: "", prompt: "" } : { type, text: "" }; change({ body: [...selected.body, block] }); };
  const moveBlock = (index: number, direction: -1 | 1) => { if (!selected) return; const next = [...selected.body]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; change({ body: next }); };
  const deleteBlock = (index: number) => { if (!selected) return; change({ body: selected.body.filter((_, itemIndex) => itemIndex !== index) }); };

  const regenerateImage = async (kind: "cover" | "body", blockIndex?: number) => {
    if (!selected) return; setBusy("image"); setNotice(null);
    try { const base = await persistCurrent(); if (!base) return; const result = await callApi<{ article: Article }>("/api/wechat/image", { method: "POST", body: JSON.stringify({ id: base.id, kind, blockIndex, prompt: kind === "cover" ? base.cover_prompt : blockIndex !== undefined && base.body[blockIndex].type === "image" ? base.body[blockIndex].prompt : "" }) }); replaceArticle(result.article); setNotice({ kind: "ok", text: "图片已更新" }); }
    catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "图片生成失败" }); }
    finally { setBusy(""); }
  };

  const uploadImage = async (kind: "cover" | "body", blockIndex: number | undefined, file: File) => {
    if (!selected) return; setBusy("image");
    try { const base = await persistCurrent(); if (!base) return; const form = new FormData(); form.set("id", base.id); form.set("kind", kind); if (blockIndex !== undefined) form.set("blockIndex", String(blockIndex)); form.set("file", file); const result = await callApi<{ article: Article }>("/api/wechat/image", { method: "POST", headers: {}, body: form }); replaceArticle(result.article); setNotice({ kind: "ok", text: "图片已上传并转换" }); }
    catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "图片上传失败" }); }
    finally { setBusy(""); }
  };

  const sendDraft = async (allowRedLines = false) => {
    if (!selected || !configured) return;
    setBusy("send"); setNotice(null);
    try { const base = await persistCurrent(); if (!base) return; const result = await callApi<{ article: Article }>("/api/wechat/draft", { method: "POST", body: JSON.stringify({ id: base.id, allowRedLines }) }); replaceArticle(result.article); setDirty(false); setDraftMissing(false); setNotice({ kind: "ok", text: allowRedLines ? "已记录确认并送进草稿箱" : "已进草稿箱" }); }
    catch (error) {
      const message = error instanceof Error ? error.message : "送出草稿失败";
      const data = (error as Error & { data?: { article?: Article; guard?: Article["guard_result"] } }).data;
      if (data?.article) replaceArticle(data.article);
      if (data?.guard && selected) replaceArticle({ ...selected, guard_result: data.guard });
      setDraftMissing(message.includes("另存为新草稿")); setNotice({ kind: "error", text: message });
    }
    finally { setBusy(""); }
  };

  const confirmOverride = () => {
    if (!selected || !guardHits.length || guardHits.some((hit) => hit.field === "format")) return;
    if (window.confirm("你确认这些文字可以使用吗？确认后只会跳过文字红线，格式与图片检查仍会执行。")) void sendDraft(true);
  };

  const resolveUnknown = async (hasDraft: boolean) => {
    if (!selected) return;
    setBusy("unknown");
    try {
      const result = await callApi<{ article: Article; found?: boolean }>("/api/wechat/draft/resolve", { method: "POST", body: JSON.stringify({ id: selected.id, confirmed: hasDraft ? "has" : "missing" }) });
      replaceArticle(result.article); setNotice({ kind: "info", text: hasDraft ? (result.found ? "已找到草稿箱里的同标题草稿，可以继续编辑或更新。" : "没找到同标题草稿，文章已改为失败，可确认后重新送出。") : "已记录草稿箱里没有这份草稿，确认后可重新送出。" });
    } catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "记录结果失败" }); }
    finally { setBusy(""); }
  };

  const previewBlocks = selected?.body.map((block) => block.type === "image" && !block.url ? { ...block, url: PLACEHOLDER } : block) || [];
  const previewHtml = renderWechatHtml(previewBlocks);
  const currentTopic = topic || selected?.topic || "";
  const selectedBodyChars = selected?.body.filter((block) => block.type !== "image").reduce((total, block) => total + block.text.length, 0) || 0;

  const runCopyGuard = (): WechatGuardHit[] => {
    if (!selected) return [];
    const hits = checkWechatCopyGuard(selected.title, selected.digest, selected.body, buildWechatCopyHtml(selected.body));
    setCopyGuardHits(hits);
    return hits;
  };

  const copyText = async (kind: "title" | "digest" | "body") => {
    if (!selected) return;
    const hits = runCopyGuard();
    setCopyBusy(kind);
    try {
      const text = kind === "title" ? selected.title : kind === "digest" ? selected.digest : buildWechatCopyText(selected.body);
      if (kind === "body" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        const html = buildWechatCopyHtml(selected.body);
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        })]);
        setNotice({ kind: hits.length ? "info" : "ok", text: hits.length ? `正文已复制；请先看 ${hits.length} 项红线提醒。` : "正文已复制（含格式），可以贴到微信编辑器。" });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setNotice({ kind: hits.length ? "info" : "ok", text: hits.length ? `已复制纯文字；请先看 ${hits.length} 项红线提醒。` : "已复制纯文字。" });
      } else throw new Error("浏览器不支持剪贴板");
    } catch (error) {
      if (kind === "body" && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(buildWechatCopyText(selected.body));
          setNotice({ kind: "info", text: "浏览器不支持富文本，已退回复制纯文字。" });
        } catch { setNotice({ kind: "error", text: "复制失败，请检查浏览器剪贴板权限。" }); }
      } else setNotice({ kind: "error", text: error instanceof Error ? error.message : "复制失败，请检查浏览器剪贴板权限。" });
    } finally { setCopyBusy(""); }
  };

  const downloadImages = async () => {
    if (!selected) return;
    const downloads = getWechatImageDownloads(selected.cover_url, selected.body);
    if (!downloads.length) { setNotice({ kind: "info", text: "目前没有可下载的封面或内文图片。" }); return; }
    setCopyBusy("images");
    try {
      for (const download of downloads) {
        const response = await fetch(download.url, { credentials: "same-origin" });
        if (!response.ok) throw new Error(`${download.filename} 下载失败（${response.status}）`);
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = download.filename;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        await new Promise((resolve) => window.setTimeout(resolve, 120));
      }
      setNotice({ kind: "ok", text: `已开始下载 ${downloads.length} 张图片。` });
    } catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "图片下载失败" }); }
    finally { setCopyBusy(""); }
  };

  return (
    <main className="min-h-dvh bg-slate-950 text-slate-100 p-4 sm:p-6">
      <div className="mx-auto max-w-[1680px] space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-800 pb-4">
          <div><p className="text-xs text-teal-300">独立工作区 · 最后由真人在微信后台定时发表</p><h1 className="mt-1 text-2xl font-black tracking-tight text-white" aria-label="和频共振服务号">{titleVisible}<span className="text-teal-300">▌</span></h1></div>
          <Button variant="ghost" onClick={() => window.open("https://mp.weixin.qq.com", "_blank", "noopener,noreferrer")}>打开微信后台</Button>
        </header>
        {notice && <div className={`rounded-lg border px-3 py-2 text-sm ${notice.kind === "error" ? "border-rose-500/40 bg-rose-500/10 text-rose-200" : notice.kind === "ok" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-slate-700 bg-slate-900 text-slate-200"}`}>{notice.text}</div>}
        <div className="flex gap-1 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/60 p-1 lg:hidden">
          {([ ["article", "文章"], ["edit", "编辑"], ["preview", "预览"] ] as const).map(([key, label]) => <Button key={key} size="sm" variant="ghost" active={tab === key} onClick={() => setTab(key)} className="flex-1">{label}</Button>)}
        </div>
        <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_410px]">
          <aside className={`${tab === "article" ? "" : "hidden lg:block"} rounded-xl border border-slate-800 bg-slate-900/50 p-3`}>
            <div className="mb-3 text-xs font-bold text-slate-400">文章列表</div>
            <div className="space-y-2">{displayArticles.map((article) => <button type="button" key={article.id} onClick={() => { if (dirty && !window.confirm("当前文章有未保存修改，要切换吗？")) return; setDirty(false); setSelectedId(article.id); setTopic(""); setTab("edit"); }} className={`w-full rounded-lg border p-2 text-left transition active:scale-95 ${article.id === selectedId ? "border-teal-400/60 bg-teal-500/10" : "border-slate-800 bg-slate-950/40 hover:border-slate-700"}`}><div className="truncate text-xs font-bold">{article.series_no !== null ? `#${article.series_no} ` : ""}{article.title || article.topic}</div><div className="mt-1 text-[10px] text-slate-500">{article.series ? `${article.series} · ` : ""}{statusText[article.status]}</div></button>)}</div>
            <Button className="mt-3 w-full" variant="secondary" onClick={() => setSeriesImportOpen((value) => !value)}>匯入系列表</Button>
            {seriesImportOpen && <div className="mt-3 rounded-lg border border-slate-700 bg-slate-950 p-2"><label className="block text-[11px] text-slate-400">系列名称<input value={seriesName} onChange={(event) => setSeriesName(event.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white" placeholder="看不见的规则" /></label><textarea value={seriesText} onChange={(event) => setSeriesText(event.target.value)} rows={8} className="mt-2 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white" placeholder="贴上含 Tab 的系列表" /><Button size="sm" className="mt-2 w-full" onClick={previewSeries}>预览</Button>{seriesPreview.length > 0 && <><div className="mt-2 max-h-48 space-y-1 overflow-auto text-[10px] text-slate-300">{seriesPreview.map((row) => <div key={row.series_no} className="rounded border border-slate-800 p-1">#{row.series_no} {row.title}<br />{row.unitTitle} · {row.readerQuestion}</div>)}</div><Button size="sm" variant="primary" loading={seriesBusy} className="mt-2 w-full" onClick={() => void createSeries()}>建立 {seriesPreview.length} 篇</Button></>}</div>}
            <label className="mt-4 block text-xs text-slate-400">新题目<input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="输入一个想讨论的题目" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white outline-none focus:border-teal-400" /></label>
            <Button className="mt-2 w-full" variant="primary" loading={busy === "generate" || busy === "image"} onClick={generate}>一键生成文章和图片</Button>
            {(busy === "generate" || busy === "image") && <p className="mt-2 text-[11px] text-teal-300">当前步骤：{step}</p>}
          </aside>
          <section className={`${tab === "edit" ? "" : "hidden lg:block"} min-w-0 rounded-xl border border-slate-800 bg-slate-900/50 p-4`}>
            {!selected ? <div className="flex min-h-[420px] items-center justify-center text-sm text-slate-500">先输入题目并生成一篇文章</div> : <>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-bold text-white">编辑内容</h2><div className="flex gap-2"><Button size="sm" variant="secondary" loading={busy === "save"} onClick={() => void save({ title: selected.title, digest: selected.digest, body: selected.body, planned_at: selected.planned_at })}>保存</Button><Button size="sm" variant="primary" loading={busy === "send"} disabled={!configured || selected.status === "sending"} onClick={() => void sendDraft()}>送到服务号草稿箱</Button></div></div>
              {!configured && <p className="mt-2 text-xs text-amber-300">目前用复制贴上；服务号认证通过并填好密钥后才启用送入草稿箱。</p>}
              {selected.draft_media_id && selected.status !== "in_draft_box" && <p className="mt-2 text-xs text-amber-300">草稿箱里是旧版本，请保存后重新送出。</p>}
              {selected.last_error && <p className="mt-2 text-xs text-rose-300">{selected.last_error}</p>}
              {draftMissing && <Button size="sm" variant="secondary" className="mt-2" onClick={() => { setDraftMissing(false); void save({ status: "draft", draft_media_id: null, last_error: null }); }}>另存为新草稿</Button>}
              {selected.status === "unknown" && <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"><p>结果不明，请先到草稿箱确认，不会自动重送。</p><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="success" loading={busy === "unknown"} onClick={() => resolveUnknown(true)}>草稿箱里有</Button><Button size="sm" variant="danger" loading={busy === "unknown"} onClick={() => resolveUnknown(false)}>草稿箱里没有</Button></div></div>}
              {guardHits.length > 0 && <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-100"><p className="font-bold">检查挡下的项目（点击可跳到原文）</p><div className="mt-2 space-y-1.5">{guardHits.map((blocker, index) => { const key = `${blocker.field}-${blocker.blockIndex ?? ""}-${blocker.word}`; return <button type="button" key={`${key}-${index}`} onClick={() => focusGuardHit(blocker)} className="block w-full rounded border border-rose-500/20 bg-rose-950/30 p-2 text-left hover:border-rose-400"><span className="font-bold">{GUARD_FIELD_LABEL[blocker.field] || blocker.field}{blocker.field === "body" || blocker.field === "image_alt" ? ` · 第 ${(blocker.blockIndex ?? 0) + 1} 段` : ""}</span> · 「{blocker.word}」<span className="mt-1 block text-rose-200">{blocker.sentence}</span></button>; })}</div>{guardHits.every((hit) => hit.field !== "format") && configured && <Button size="sm" variant="danger" className="mt-3" loading={busy === "send"} onClick={confirmOverride}>这些我确认可以用，仍要送出</Button>}{guardHits.every((hit) => hit.field !== "format") && !configured && <p className="mt-2 text-[11px] text-amber-200">服务号密钥未设置，暂时只能复制贴上。</p>}</div>}
              <label id="wechat-title" className={`mt-4 block rounded-lg p-1 text-xs text-slate-400 ${guardHits.some((hit) => hit.field === "title") ? "border-2 border-rose-500 bg-rose-500/10" : ""}`}>标题 <span className="text-slate-600">{[...selected.title].length}/32</span>{guardHits.some((hit) => hit.field === "title") && <span className="mt-1 block text-rose-200">{highlightGuardText(guardHits.filter((hit) => hit.field === "title").map((hit) => hit.sentence).join("；"), guardHits.filter((hit) => hit.field === "title").map((hit) => hit.word))}</span>}<input value={selected.title} maxLength={32} onChange={(event) => change({ title: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-base text-white outline-none focus:border-teal-400" /></label>
              {selected.brief && <div className="mt-3 rounded-lg border border-teal-500/30 bg-teal-500/5 p-3"><div className="mb-2 text-xs font-bold text-teal-200">系列四栏 · {selected.series || ""} #{selected.series_no || ""}</div>{([ ["readerQuestion", "客人心里的问题"], ["physics", "物理现象"], ["psychology", "心理学落点"], ["unitTitle", "单元标题"], ["unitQuestion", "单元要回答的问题"] ] as const).map(([key, label]) => <label key={key} className="mt-2 block text-[11px] text-slate-400">{label}<textarea value={selected.brief?.[key] || ""} onChange={(event) => change({ brief: selected.brief ? { ...selected.brief, [key]: event.target.value } : null })} rows={key === "physics" || key === "psychology" ? 3 : 2} className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white" /></label>)}</div>}
              <label id="wechat-digest" className={`mt-3 block rounded-lg p-1 text-xs text-slate-400 ${guardHits.some((hit) => hit.field === "digest") ? "border-2 border-rose-500 bg-rose-500/10" : ""}`}>摘要 <span className="text-slate-600">{[...selected.digest].length}/120</span>{guardHits.some((hit) => hit.field === "digest") && <span className="mt-1 block text-rose-200">{highlightGuardText(guardHits.filter((hit) => hit.field === "digest").map((hit) => hit.sentence).join("；"), guardHits.filter((hit) => hit.field === "digest").map((hit) => hit.word))}</span>}<textarea value={selected.digest} maxLength={120} onChange={(event) => change({ digest: event.target.value })} rows={2} className="mt-1 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-teal-400" /></label>
              {selected.review_status && <details className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3"><summary className="cursor-pointer text-xs font-bold text-amber-200">去 AI 味审稿：{selected.review_status === "成功" ? `成功，改 ${selected.review_changes.length} 处` : `失败：${selected.review_error || "未知原因"}`}</summary>{selected.review_changes.length > 0 && <div className="mt-2 space-y-2 text-xs text-slate-300">{selected.review_changes.map((item, index) => <div key={index} className="border-t border-slate-800 pt-2"><div>原句：{item.original}</div><div>改后：{item.revised}</div><div className="text-slate-500">原因：{item.reason}</div></div>)}</div>}{selected.original_body && <Button size="sm" variant="secondary" className="mt-3" onClick={() => { change({ body: selected.original_body || selected.body, review_status: "無效" }); void save({ body: selected.original_body || selected.body, review_status: "無效" }); }}>还原原文</Button>}</details>}
              <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3"><div className="flex items-center justify-between"><span className="text-xs font-bold text-slate-400">封面</span><div className="flex gap-2"><Button size="sm" onClick={() => regenerateImage("cover")} loading={busy === "image"}>重新生成</Button><label className="inline-flex h-7 cursor-pointer items-center rounded-lg border border-slate-700 px-2.5 text-[11px] font-bold text-slate-300">上传<input type="file" accept="image/jpeg,image/png" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadImage("cover", undefined, file); }} /></label></div></div>{selected.cover_url ? <img src={selected.cover_url} alt="封面" className="mt-2 h-28 w-full rounded object-cover" /> : <div className="mt-2 flex h-28 items-center justify-center rounded bg-slate-900 text-xs text-slate-600">尚未生成封面</div>}</div>
              <div className="mt-4 space-y-3"><div className="flex items-center justify-between"><span className="text-xs font-bold text-slate-400">正文区块 <span className={selectedBodyChars < 1500 ? "text-amber-300" : "text-slate-500"}>· {selectedBodyChars} 字</span></span><div className="flex flex-wrap gap-1">{(["p", "h2", "key", "image", "cta"] as const).map((type) => <Button key={type} size="sm" variant="ghost" onClick={() => addBlock(type)}>+{type}</Button>)}</div></div>{selectedBodyChars < 1500 && <p className="text-xs text-amber-300">正文少于 1500 字，建议补足后再送出。</p>}{selected.body.map((block, index) => { const blockHits = guardHits.filter((hit) => (hit.field === "body" || hit.field === "image_alt") && hit.blockIndex === index); const highlighted = focusedGuardKey && blockHits.some((hit) => `${hit.field}-${hit.blockIndex ?? ""}-${hit.word}` === focusedGuardKey); const blockClass = blockHits.length || highlighted ? "border-2 border-rose-500 bg-rose-500/10" : "border-slate-800 bg-slate-950/50"; return <div id={`wechat-block-${index}`} key={`${index}-${block.type}`} className={`rounded-lg border p-3 ${blockClass}`}><div className="mb-2 flex items-center justify-between text-[11px] font-bold text-slate-500"><span>{block.type} · 区块 {index + 1}</span><div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => moveBlock(index, -1)}>上移</Button><Button size="sm" variant="ghost" onClick={() => moveBlock(index, 1)}>下移</Button><Button size="sm" variant="danger" onClick={() => deleteBlock(index)}>删除</Button></div></div>{blockHits.length > 0 && <div className="mb-2 rounded bg-rose-950/50 p-2 text-xs text-rose-100">{highlightGuardText(blockHits.map((hit) => hit.sentence).join("；"), blockHits.map((hit) => hit.word))}</div>}{block.type === "image" ? <><input value={block.alt} onChange={(event) => changeBlock(index, { alt: event.target.value })} placeholder="图片说明" className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white" /><input value={block.prompt} onChange={(event) => changeBlock(index, { prompt: event.target.value })} placeholder="英文图片描述" className="mt-2 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white" /><div className="mt-2 flex gap-2"><Button size="sm" onClick={() => regenerateImage("body", index)} loading={busy === "image"}>重新生成</Button><label className="inline-flex h-7 cursor-pointer items-center rounded-lg border border-slate-700 px-2.5 text-[11px] font-bold text-slate-300">上传<input type="file" accept="image/jpeg,image/png" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadImage("body", index, file); }} /></label></div></> : <textarea value={block.text} onChange={(event) => changeBlock(index, { text: event.target.value })} rows={block.type === "h2" ? 2 : 4} className="w-full resize-y rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm leading-7 text-white outline-none focus:border-teal-400" />}</div>; })}</div>
              <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3"><div className="text-xs font-bold text-slate-400">预定时间（提醒用，要到微信后台设定）</div><SchedulePicker value={localInputValue(selected.planned_at)} onChange={(value) => change({ planned_at: value ? new Date(value).toISOString() : null })} /><div className="mt-1 text-[11px] text-slate-500">这里只保存提醒时间，不代表微信已经排程。</div>{sameMonthCount >= 4 && <div className="mt-2 text-xs text-amber-300">这个月已有 4 篇，请在微信后台安排时错开。</div>}</div>
            </>}
          </section>
          <section className={`${tab === "preview" ? "" : "hidden lg:block"} rounded-xl border border-slate-800 bg-slate-900/50 p-4`}>
            <div className="mb-3 text-xs font-bold text-slate-400">手机预览 · 390px</div>
            {selected && <div className="mb-4 rounded-lg border border-teal-500/30 bg-teal-500/5 p-3">
              <div className="text-xs font-bold text-teal-200">手动贴到微信</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" loading={copyBusy === "title"} onClick={() => void copyText("title")}>复制标题</Button>
                <Button size="sm" loading={copyBusy === "digest"} onClick={() => void copyText("digest")}>复制摘要</Button>
                <Button size="sm" variant="primary" loading={copyBusy === "body"} onClick={() => void copyText("body")}>复制正文（含格式）</Button>
                <Button size="sm" loading={copyBusy === "images"} onClick={() => void downloadImages()}>下载全部图片</Button>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">正文会同时复制富文本和纯文字；浏览器不支持时自动退回纯文字。</p>
              {copyGuardHits.length > 0 && <div className="mt-3 rounded border border-rose-500/40 bg-rose-500/10 p-2 text-xs text-rose-200"><p className="font-bold">复制前检查发现 {copyGuardHits.length} 项红线／禁用词（仍可继续复制）</p><ul className="mt-1 list-disc space-y-1 pl-4">{copyGuardHits.map((hit, index) => <li key={`${hit.field}-${hit.word}-${index}`}>「{hit.word}」：{hit.sentence}</li>)}</ul></div>}
            </div>}
            <div className="mx-auto w-[390px] max-w-full overflow-hidden rounded-[28px] border-8 border-slate-800 bg-white shadow-2xl"><iframe title="文章手机预览" sandbox="" srcDoc={previewHtml} className="h-[680px] w-full border-0 bg-white" /></div>
            {selected?.status === "in_draft_box" && !dirty && <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200"><p className="font-bold">已进草稿箱</p><ol className="mt-2 list-decimal space-y-1 pl-4"><li>打开微信后台的草稿箱</li><li>用手机预览并修改</li><li>按「发表」旁的「定时发表」，选择预定时间</li></ol><Button size="sm" className="mt-3" onClick={() => window.open("https://mp.weixin.qq.com", "_blank", "noopener,noreferrer")}>打开微信后台</Button></div>}
          </section>
        </div>
        <p className="text-right text-[11px] text-slate-600">{currentTopic ? `当前题目：${currentTopic}` : "文章与图片内容使用简体中文"}</p>
      </div>
    </main>
  );
}
