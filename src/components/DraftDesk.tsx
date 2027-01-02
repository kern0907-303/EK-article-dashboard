"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { followThreadsTime, threadsDefaultTime, threadsStatusLabel, isDeskPerformancePost, threadsPendingChange } from "@/lib/draft-desk";
import { createDeskRequestGate, runLatestDeskRequest } from "@/lib/desk-latest-request";
import { firstParagraph, inputToIso, median, replaceOpening, taipeiInput, taipeiLabel, mergeDeskImage, deskHitExplanation, deskScheduleAction, continueDeskAction, type DeskAction, type DeskHit, type Draft } from "@/lib/draft-desk";

type Card = Pick<Draft, "id" | "status" | "first_sentence" | "image_thumb_url" | "suggested_at"> & {
  threads_queue?: { status: string; scheduled_at: string; error: string | null } | null;
  queue_id?: string | null; publish_queue?: { status: string; scheduled_at: string; error: string | null } | null;
};
type Post = { queueId: string; title?: string | null; group: string; views72h: number | null; readerReplies: number | null; commentFailed?: boolean; publishedAt: string; brand: string; platform: string };
type Tab = "draft" | "scheduled" | "performance";
const labels: Record<Tab, string> = { draft: "待看", scheduled: "已排", performance: "成效" };
const button = "min-h-11 rounded-xl border border-[#9dbbbd] bg-white px-4 py-2 font-semibold text-[#0e6b63] disabled:opacity-50";
const primary = "min-h-11 rounded-xl bg-gradient-to-r from-[#0e6b63] to-[#2b8fd6] px-4 py-2 font-semibold text-white disabled:opacity-50";
const box = "rounded-2xl border border-[#c4d9dc] bg-white p-4";
const field = "w-full rounded-xl border border-[#9dbbbd] bg-white p-3 text-[17px] text-[#17303a] outline-[#0e6b63]";
const fmt = (v: number | null | undefined) => v == null ? "還沒有數字" : v.toLocaleString("zh-TW");

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "操作失敗"), { details: data });
  return data;
}
const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

function Header() {
  return <header className="flex items-center gap-3 border-b border-[#b9d0d3] bg-white px-4 py-3">
    <img src="/brand/abl-logo.png" alt="ABL" className="h-11 w-11 rounded-lg object-contain" />
    <div className="flex-1"><div className="text-xl font-bold">稿件台</div><div className="text-sm text-[#4a6f77]">艾伯林 · ABL</div></div>
    <details className="relative"><summary className={button + " cursor-pointer list-none"}>其他</summary>
      <nav className="absolute right-0 z-20 mt-2 w-48 space-y-1 rounded-xl border bg-white p-2 shadow-lg">
        {[["/workspace","主工作區"],["/auto-pipeline","自動流水線"],["/needs-attention","待處理"],["/performance","成效頁"],["/derivatives","多平台衍生"],["/special-writing","特殊寫法"],["/wechat","和频共振服務號"]].map(([href, name]) =>
          <Link key={href} href={href} className="block rounded-lg p-3 hover:bg-[#eaf2f3]">{name}</Link>)}
      </nav>
    </details>
  </header>;
}

function Performance() {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    request("/api/post-performance").then(d => setPosts((d.posts || []).filter(isDeskPerformancePost)))
      .catch(e => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return <section className="space-y-3">
    <button className={button} onClick={load}>重新整理</button>
    {error && <p role="alert">{error}</p>}
    {!posts && !error && <p>讀取中…</p>}
    {posts && ["真實對話文", "舊的自動稿"].map(group => <section className={box} key={group}>
      <h2 className="text-xl font-bold">{group}</h2>
      {(["facebook","threads"] as const).map(platform => {
        const rows = posts.filter(p => p.group === group && p.platform === platform);
        const replies = rows.map(p => p.readerReplies).filter((v): v is number => v != null);
        const name = platform === "facebook" ? "臉書" : "Threads";
        return <div className="mt-3" key={platform}>
          <h3 className="font-bold">{name}</h3>
          <p className="my-2 text-[#4a6f77]">{rows.length} 篇 · 72 小時瀏覽中位數 {fmt(median(rows.map(p => p.views72h)))} · 留言 {fmt(replies.length ? replies.reduce((a,b) => a+b,0) : null)}</p>
          {group === "真實對話文" && rows.length < 6 && <p>篇數還少，先看方向</p>}
          {rows.map(p => <div className="border-t border-[#dce8e9] py-3" key={p.queueId + p.publishedAt}>
            <p className="font-semibold">{name} · {p.title || "已發布的對話文"}</p>
            <p className="text-sm text-[#4a6f77]">{taipeiLabel(p.publishedAt)} · 瀏覽 {fmt(p.views72h)} · 留言 {fmt(p.readerReplies)}</p>
            {p.commentFailed && <p className="text-[#a14b24]">貼文已發，留言沒貼上</p>}
          </div>)}
        </div>;
      })}
    </section>)}
  </section>;
}

export default function DraftDesk({ id }: { id?: string }) {
  const [tab, setTab] = useState<Tab>("draft");
  const [cards, setCards] = useState<Card[]>([]);
  const [counts, setCounts] = useState<Partial<Record<Tab, number>>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const gate = useRef(createDeskRequestGate());
  const load = useCallback(() => {
    if (!initialized || tab === "performance") return;
    return runLatestDeskRequest(gate.current, () => request("/api/desk?tab=" + tab), {
      start: () => { setLoading(true); setError(""); },
      success: data => { setCards(data.rows); setCounts(c => ({ ...c, [tab]: data.count })); },
      error: e => setError((e as Error).message),
      finish: () => setLoading(false),
    });
  }, [initialized, tab]);
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("tab");
    if (initial === "scheduled" || initial === "performance") setTab(initial);
    setInitialized(true);
    let active = true;
    if (!id) request("/api/desk?tab=counts").then(data => {
      if (active) setCounts(c => ({ ...data, ...c }));
    }).catch(() => {});
    return () => { active = false; };
  }, [id]);
  useEffect(() => {
    if (!id && initialized) void load();
    return () => gate.current.invalidate();
  }, [id, initialized, load]);
  return <main className="min-h-dvh bg-[#eaf2f3] pb-24 text-[17px] text-[#17303a]">
    <div className="mx-auto max-w-2xl">
      <Header />
      <div className="space-y-4 p-4">
        {id ? <DraftEditor id={id} /> : tab === "performance" ? <Performance /> : <>
          <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">{labels[tab]}</h1>
            <button className={button} onClick={() => void load()} disabled={loading}>重新整理</button></div>
          {error && <p role="alert">{error}</p>}
          {loading && <p>讀取中…</p>}
          {!loading && !cards.length && !error && <p>目前沒有稿件。</p>}
          {cards.map(c => <Link key={c.id} href={"/desk/" + c.id} className={box + " flex items-center gap-3"}>
            {c.image_thumb_url ? <img src={c.image_thumb_url} alt="" className="h-20 w-16 rounded-lg object-cover" /> :
              <span className="flex h-20 w-16 items-center justify-center rounded-lg bg-[#eaf2f3] text-sm">無圖</span>}
            <span className="flex-1"><span className="block font-bold">{c.first_sentence || "尚無標題"}</span>
              <span className="block text-sm text-[#4a6f77]">{c.publish_queue?.scheduled_at || c.suggested_at ? taipeiLabel(c.publish_queue?.scheduled_at || c.suggested_at!) : "尚未選時間"}</span>
              {c.status === "rework" && <span>等 Claude 重寫</span>}
              {c.publish_queue?.status === "failed" && <span className="text-[#a14b24]">沒有發出去 · {c.publish_queue.error || "請確認原因"}</span>}
              {c.status === "scheduled" && !c.publish_queue && <span>找不到排程，請重新排</span>}
              {tab === "scheduled" && <>
                <span className="block">臉書 · {({ pending:"已排", sending:"發送中", sent:"已發出", partial:"部分發出", failed:"沒有發出去" } as Record<string,string>)[c.publish_queue?.status || ""] || "找不到排程"}</span>
                <span className="block">Threads · {threadsStatusLabel(c.threads_queue as Draft["threads_queue"])}
                  {c.threads_queue?.status === "pending" ? " " + taipeiLabel(c.threads_queue.scheduled_at) : ""}</span>
              </>}
            </span>
          </Link>)}
        </>}
      </div>
    </div>
    {!id && <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-[#b9d0d3] bg-white pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-2xl">
        {(["draft","scheduled","performance"] as Tab[]).map(t => <button key={t} className={"min-h-14 flex-1 font-bold " + (!id && tab === t ? "text-[#0e6b63]" : "text-[#4a6f77]")}
          onClick={() => {
            if (id) window.location.href = "/desk?tab=" + t;
            else if (t !== tab) {
              gate.current.invalidate();
              setCards([]); setError(""); setLoading(t !== "performance"); setTab(t);
            }
          }}>
          {labels[t]} {t !== "performance" && counts[t] != null ? counts[t] : ""}
        </button>)}
      </div>
    </nav>}
  </main>;
}

function GrowingText({ value, onChange, onBlur, disabled }: {
  value: string; onChange: (v: string) => void; onBlur: () => void; disabled: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resize = () => { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [value]);
  return <textarea ref={ref} className={field + " resize-none overflow-hidden"} rows={8}
    value={value} disabled={disabled} onChange={e => onChange(e.target.value)} onBlur={onBlur} />;
}

type Undo = { kind: "cancel" | "schedule" | "undo_rework" | "threads_cancel"; at?: string | null };
function DraftEditor({ id }: { id: string }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = useRef<Draft | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const dirty = useRef(false);
  const threadsDirty = useRef(false);
  const candidateDirty = useRef(false);
  const [saveState, setSaveState] = useState("已存");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [scene, setScene] = useState("");
  const [showImage, setShowImage] = useState(false);
  const [imageNotice, setImageNotice] = useState("");
  const [scheduledImageDirty, setScheduledImageDirty] = useState(false);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<Undo | null>(null);
  const [hits, setHits] = useState<DeskHit[]>([]);
  const [normalized, setNormalized] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<DeskAction | null>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [reminded, setReminded] = useState(false);
  const [forceAllowed, setForceAllowed] = useState(false);
  const [confirmThreads, setConfirmThreads] = useState(false);
  const [checkPlatform, setCheckPlatform] = useState<"facebook" | "threads">("facebook");
  const set = useCallback((d: Draft) => { current.current = d; setDraft(d); }, []);
  useEffect(() => { request("/api/desk/" + id).then(set).catch(e => setError(e.message)); }, [id, set]);
  const change = (values: Partial<Draft>) => {
    if (!current.current) return;
    if (current.current.status === "scheduled" && ("image_url" in values || "extra_images" in values)) setScheduledImageDirty(true);
    if ("candidate_image_url" in values || "candidate_thumb_url" in values) candidateDirty.current = true;
    const previous = current.current;
    if ("threads_content" in values || "threads_at" in values || "also_threads" in values) threadsDirty.current = true;
    set({ ...previous, ...values });
    if (previous.status !== "scheduled") { dirty.current = true; setSaveState("等待儲存"); }
    else if (threadsDirty.current) setSaveState("等待儲存");
  };
  const save = useCallback(() => {
    chain.current = chain.current.catch(() => {}).then(async () => {
      const d = current.current;
      if (!d || (!dirty.current && !threadsDirty.current)) return;
      const threadsOnly = d.status === "scheduled";
      if (threadsOnly && !threadsDirty.current) return;
      const saveCandidate = candidateDirty.current;
      const saveThreads = threadsDirty.current;
      candidateDirty.current = false; threadsDirty.current = false;
      dirty.current = false; setSaveState("儲存中");
      try {
        const saved = await request("/api/desk/" + id, json("PATCH", {
          revision: d.revision, threadsOnly,
          ...(threadsOnly ? {} : { content: d.content, opening_index: d.opening_index, image_url: d.image_url,
            image_thumb_url: d.image_thumb_url, extra_images: d.extra_images || [],
            ...(saveCandidate ? { candidate_image_url: d.candidate_image_url, candidate_thumb_url: d.candidate_thumb_url } : {}),
            suggested_at: d.suggested_at, also_website: d.also_website }),
          threads_content: d.threads_content, threads_at: d.threads_at, also_threads: d.also_threads,
        })) as Draft;
        if (current.current === d) set({ ...d, revision: saved.revision, opening_reference: saved.opening_reference });
        else if (current.current) set({ ...current.current, revision: saved.revision });
        setSaveState(dirty.current || threadsDirty.current ? "等待儲存" : "已存");
      } catch (e) {
        if (saveCandidate) candidateDirty.current = true;
        if (saveThreads) threadsDirty.current = true;
        if (!threadsOnly) dirty.current = true;
        setSaveState("沒存到，再試一次"); setError((e as Error).message); throw e;
      }
    });
    return chain.current;
  }, [id, set]);
  useEffect(() => {
    if (!draft || (!dirty.current && !threadsDirty.current)) return;
    const timer = setTimeout(() => { void save().catch(() => {}); }, 2000);
    return () => clearTimeout(timer);
  }, [draft, save]);
  const action = async (kind: string, extra: Record<string, unknown> = {}) => {
    if (busy || imageBusy) return;
    setBusy(true); setError(""); setHits([]); setNotice(""); setUndo(null); setForceAllowed(false); setConfirmThreads(false);
    try {
      await save();
      const d = current.current!;
      const data = await request("/api/desk/" + id, json("POST", {
        action: kind, revision: d.revision, content: d.content, image_url: d.image_url,
        image_thumb_url: d.image_thumb_url, extra_images: d.extra_images || [], opening_index: d.opening_index, at: d.suggested_at,
        also_website: d.also_website, threads_content: d.threads_content,
        threads_at: d.threads_at || (d.threads_queue?.status === "pending" ? d.threads_queue.scheduled_at : threadsDefaultTime(d.suggested_at)), also_threads: d.also_threads, ...extra,
      }));
      if (data.draft) {
        if (scheduledImageDirty && !["schedule","edit"].includes(kind)) {
          set({ ...data.draft, image_url: d.image_url, image_thumb_url: d.image_thumb_url, extra_images: d.extra_images });
          if (kind === "cancel") { dirty.current = true; setScheduledImageDirty(false); }
        } else set(data.draft);
        if (kind === "schedule" || kind === "edit") setScheduledImageDirty(false);
      }
      else if (data.id) set(data);
      else if (kind === "validate") {
        if (data.content === d.content) setNotice("文字檢查通過");
        else { setNormalized(data.content); setPendingAction(null); }
        return;
      }
      const saveCancelledImages = scheduledImageDirty && kind === "cancel";
      dirty.current = saveCancelledImages;
      setSaveState(saveCancelledImages ? "等待儲存" : "已存"); setNormalized(null); setPendingAction(null);
      const updated = data.draft || data;
      const at = updated.suggested_at || d.suggested_at;
      const label = at ? taipeiLabel(at) : "";
      if (kind === "schedule") {
        setNotice("臉書已排 " + label + (updated.threads_queue?.status === "pending"
          ? " · Threads 已排 " + taipeiLabel(updated.threads_queue.scheduled_at) : "")); setUndo({ kind: "cancel" });
      } else if (kind === "threads_schedule") { setNotice("Threads 已排 " + (updated.threads_queue?.scheduled_at ? taipeiLabel(updated.threads_queue.scheduled_at) : "")); setUndo({ kind: "threads_cancel" }); }
      else if (kind === "threads_edit") setNotice("Threads 已修改");
      else if (kind === "threads_cancel") setNotice("Threads 已取消");
      else if (kind === "edit") setNotice("臉書已改好，" + label + " 會發這一版" +
        (updated.threads_queue?.status === "pending" ? " · Threads " + taipeiLabel(updated.threads_queue.scheduled_at) : ""));
      else if (kind === "cancel") {
        setNotice("已取消排程"); setUndo({ kind: "schedule", at: d.queue?.scheduled_at || d.suggested_at });
      } else if (kind === "rework") {
        setNotice("已記下。到討論串說『稿件台有退回』，Claude 就會重寫"); setUndo({ kind: "undo_rework" });
      } else if (kind === "undo_rework") setNotice("已復原退回");
      else setNotice("已更新");
    } catch (e) {
      const err = e as Error & { details?: { normalized?: string; canForce?: boolean; hits?: DeskHit[]; websitePublished?: boolean; platform?: string; canConfirmThreadsUnknown?: boolean } };
      setCheckPlatform(err.details?.platform === "threads" ? "threads" : "facebook");
      setError(err.message + (err.details?.websitePublished ? "。官網已公開，臉書還沒排" : ""));
      setHits((err.details?.hits || []).filter(h => !h.negated && h.level !== "warn"));
      if (err.details?.normalized) { setNormalized(err.details.normalized); setPendingAction({ kind, extra }); }
      if (err.details?.canConfirmThreadsUnknown) { setConfirmThreads(true); setPendingAction({ kind, extra }); }
      if (err.details?.canForce) { setForceAllowed(true); setPendingAction({ kind, extra }); }
    } finally { setBusy(false); }
  };
  const imageAction = async (file?: File) => {
    setImageBusy(true); setError(""); setHits([]);
    try {
      if (file) {
        const form = new FormData(); form.set("file", file);
        const result = await request("/api/desk/" + id + "/image", { method: "POST", body: form });
        change({ candidate_image_url: result.image_url, candidate_thumb_url: result.image_thumb_url });
      } else {
        await save();
        const result = await request("/api/desk/" + id + "/image", json("POST", { action: "generate", scene })) as Draft;
        if (current.current) set(mergeDeskImage(current.current, result));
      }
    } catch (e) {
      const err = e as Error & { details?: { remaining?: number; imageCount?: number } };
      setError(err.message + (err.details?.remaining != null ? "。這次有算一張，還剩 " + err.details.remaining + " 張" : ""));
      if (current.current && err.details?.imageCount != null)
        set({ ...current.current, image_count: err.details.imageCount });
    } finally { setImageBusy(false); }
  };
  const changeExtras = (images: NonNullable<Draft["extra_images"]>) => {
    if (current.current?.status === "scheduled") setScheduledImageDirty(true);
    change({ extra_images: images });
  };
  const moveExtra = (index: number, delta: number) => {
    const images = [...(current.current?.extra_images || [])];
    const next = index + delta;
    if (next < 0 || next >= images.length) return;
    [images[index], images[next]] = [images[next], images[index]];
    changeExtras(images);
  };
  const uploadExtras = async (files: File[]) => {
    const remaining = 3 - (current.current?.extra_images?.length || 0);
    if (files.length > remaining) {
      setImageNotice("還能加 " + remaining + " 張，請重新選擇。");
      return;
    }
    setImageBusy(true); setImageNotice("");
    const errors: string[] = [];
    for (const file of files) {
      try {
        if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 8_000_000)
          throw new Error("格式不支援或超過 8 MB");
        const form = new FormData(); form.set("file", file); form.set("kind", "extra");
        const result = await request("/api/desk/" + id + "/image", { method: "POST", body: form });
        changeExtras([...(current.current?.extra_images || []), { url: result.url, thumb: result.thumb }]);
      } catch (e) { errors.push(file.name + " 上傳失敗 · " + (e as Error).message); }
    }
    setImageNotice(errors.join("；")); setImageBusy(false);
  };
  if (!draft) return <><Link href="/desk" className={button}>返回清單</Link><p role="alert">{error || "讀取中…"}</p></>;
  const scheduled = draft.status === "scheduled";
  const readOnly = draft.status === "archived" || ["sent","partial","sending"].includes(draft.queue?.status || "");
  const failed = draft.queue?.status === "failed";
  const unknown = failed && draft.queue?.error?.includes("發送結果不明");
  const tq = draft.threads_queue;
  const threadTime = draft.threads_at || (tq?.status === "pending" ? tq.scheduled_at : threadsDefaultTime(draft.suggested_at));
  const threadLocked = tq?.status === "sent" || tq?.status === "sending";
  const threadPending = tq?.status === "pending";
  const threadChange = threadsPendingChange(draft);
  const threadEnabled = Boolean(draft.also_threads && draft.threads_content?.trim());
  const threadAction = (kind: "threads_schedule" | "threads_edit" | "threads_cancel") => {
    if (kind === "threads_schedule" && tq?.status === "failed" && tq.error?.includes("發送結果不明")) {
      if (!window.confirm("請先到 Threads 確認沒有發出。確定重新排？")) return;
      void action(kind, { confirmThreadsUnknown: true }); return;
    }
    void action(kind);
  };
  const chooseOpening = (index: number) => {
    const opening = draft.openings[index]; if (!opening) return;
    if (firstParagraph(draft.content) !== firstParagraph(draft.opening_reference || "") &&
        !window.confirm("第一段已改過，要用選擇的開頭取代嗎？")) return;
    change({ content: replaceOpening(draft.content, opening), opening_index: index, opening_reference: opening });
  };
  const submitSchedule = () => {
    const kind = deskScheduleAction(draft);
    if (kind === "edit" && draft.also_website && draft.website_payload_hash) {
      const sync = window.confirm("官網那篇要不要一起改？");
      void action("edit", { syncWebsite: sync }); return;
    }
    if (unknown && !window.confirm("請先到粉專確認沒有發出去。確定重新排？")) return;
    void action(kind, { confirmUnknown: !!unknown });
  };
  const rework = () => {
    if (!note.trim() && !reminded) {
      setReminded(true);
      noteField.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      noteField.current?.focus();
      setError("請寫下要重寫的原因。若要留空，請再按一次退回重寫。");
      return;
    }
    void action("rework", { note });
  };
  const runUndo = () => {
    if (!undo) return;
    if (undo.kind === "schedule" && (!undo.at || Date.parse(undo.at) - Date.now() < 300000)) {
      setError("時間太近，請重新選擇時間"); setUndo(null); return;
    }
    if (undo.kind === "schedule") {
      change({ suggested_at: undo.at || null });
      void action("schedule", { at: undo.at });
    } else void action(undo.kind);
  };
  return <>
    <Link href="/desk" className={button + " mb-4 inline-block"}>返回清單</Link>
    {readOnly && <p className={box}>{draft.queue?.status === "sending" ? "正在發送" : "已經發出去了"}</p>}
    <fieldset disabled={busy || readOnly} className="space-y-4">
      <section className={box + " space-y-3"}>
        <p className="font-bold">第 1 張</p>
        {draft.image_url ? <a href={draft.image_url} target="_blank" rel="noreferrer">
          <img src={draft.image_thumb_url || undefined} alt="主圖，點開看大圖" className="mx-auto max-h-96 rounded-xl object-contain" /></a> : <p>尚未放圖</p>}
        <button className={button} onClick={() => { setScene(draft.image_scene || ""); setShowImage(!showImage); }}>換一張圖</button>
        {showImage && <div className="space-y-3">
          <label>中文畫面描述<textarea className={field} value={scene} onChange={e => setScene(e.target.value)} /></label>
          <button className={primary} disabled={busy || imageBusy || !scene.trim()} onClick={() => {
            if (window.confirm("照這個畫會使用付費圖片服務，確定產生？")) void imageAction();
          }}>照這個畫</button>
          <label className="block">從相簿上傳<input type="file" accept="image/jpeg,image/png,image/webp" disabled={imageBusy}
            className="block w-full" onChange={e => { const f = e.target.files?.[0]; if (f) void imageAction(f); }} /></label>
        </div>}
        {imageBusy && <p>圖片處理中，文字仍可編輯。</p>}
        <h2 className="text-xl font-bold">說明圖</h2>
        {(draft.extra_images || []).map((image, index) => <div key={image.url + index} className="space-y-2">
          <p>第 {index + 2} 張</p>
          <a href={image.url} target="_blank" rel="noreferrer">
            <img src={image.thumb} alt={"第 " + (index + 2) + " 張，點開看大圖"} className="max-h-48 rounded-lg object-contain" />
          </a>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={index === 0 || imageBusy} onClick={() => moveExtra(index, -1)}>往前</button>
            <button className={button} disabled={index === (draft.extra_images?.length || 0) - 1 || imageBusy} onClick={() => moveExtra(index, 1)}>往後</button>
            <button className={button} disabled={imageBusy} onClick={() => changeExtras((draft.extra_images || []).filter((_, i) => i !== index))}>移除</button>
          </div>
        </div>)}
        {(draft.status !== "scheduled" || ["pending","failed"].includes(draft.queue?.status || "")) &&
          <label className="block">加說明圖 · 還能加 {3 - (draft.extra_images?.length || 0)} 張
            <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={imageBusy || (draft.extra_images?.length || 0) >= 3}
              className="block w-full" onChange={e => {
                const files = Array.from(e.target.files || []); e.target.value = "";
                if (files.length) void uploadExtras(files);
              }} />
          </label>}
        {imageNotice && <p role="alert">{imageNotice}</p>}
        {scheduledImageDirty && <p role="status" className="rounded-lg bg-amber-100 p-3 text-amber-900">圖片修改還沒套用，會照原本的圖發出</p>}
        {draft.candidate_image_url && <div className="space-y-2">
          <a href={draft.candidate_image_url} target="_blank" rel="noreferrer">
            {draft.candidate_thumb_url ? <img src={draft.candidate_thumb_url} alt="候選圖，點開看大圖" className="max-h-72 rounded-xl" /> : "點開候選圖"}
          </a>
          <button className={button} onClick={() => change({ image_url: draft.candidate_image_url, image_thumb_url: draft.candidate_thumb_url, candidate_image_url: null, candidate_thumb_url: null })}>用這張</button></div>}
      </section>
    </fieldset>
    <fieldset disabled={busy || readOnly} className="space-y-4">
      <section className={box + " space-y-3"}><h2 className="text-xl font-bold">開頭選一個</h2>
        {draft.openings.length ? draft.openings.map((opening, index) => <button key={index} className={button + " w-full text-left"} onClick={() => chooseOpening(index)}>
          {index + 1}. {opening}{draft.opening_index === index ? " ✓" : ""}</button>) : <p>尚未提供其他開頭</p>}
      </section>
      <section className={box + " space-y-3"}><h2 className="text-xl font-bold">全文</h2>
        <GrowingText value={draft.content} disabled={busy || readOnly} onChange={content => change({ content })}
          onBlur={() => { if (!scheduled && !busy && !readOnly) void save().catch(() => {}); }} />
        {!scheduled && !readOnly && <button className={button} onClick={() => void save().catch(() => {})}>{saveState}</button>}
        <p className="text-[#4a6f77]">來源 · {draft.source_note || "尚未填寫"}</p>
        <label className="block">要我重寫的話，寫哪裡不對<textarea ref={noteField} className={field} value={note} onChange={e => { setNote(e.target.value); setReminded(false); }} /></label>
        <label className="block">日期與時間（台北）<input type="datetime-local" className={field} value={taipeiInput(draft.suggested_at)}
          onChange={e => {
            const suggested_at = inputToIso(e.target.value);
            change({ suggested_at, threads_at: followThreadsTime(draft.suggested_at, draft.threads_at || (tq?.status === "pending" ? tq.scheduled_at : null), suggested_at) });
          }} /></label>
        {draft.suggested_at && <p>{taipeiLabel(draft.suggested_at)}</p>}
        <label className="flex items-center gap-3"><input type="checkbox" checked={draft.also_website} onChange={e => change({ also_website: e.target.checked })} />同時放上官網</label>
        <p className="text-sm text-[#4a6f77]">勾了會在排程時立刻公開在官網，比臉書早。首則留言會連到官網這篇。</p>
        {!draft.image_url && <p>先放一張圖</p>}
        {scheduled && !draft.queue && <p>找不到排程，請重新排</p>}
        {failed && <p>沒有發出去 · {draft.queue?.error || "請確認原因"}</p>}
        {unknown && <p>請先到粉專確認是否已發出。</p>}
        {unknown && <button className={button} onClick={() => void action("archive_unknown", { confirmUnknown: true })}>已經發出去了</button>}
        {notice && draft.status === "rework" && <button className={button} onClick={() => void navigator.clipboard.writeText("稿件台有退回")}>複製這句</button>}
      </section>
    </fieldset>
    <fieldset disabled={busy || threadLocked || draft.status === "archived"} className={box + " space-y-3"}>
      <legend className="px-1 text-xl font-bold">Threads 短版</legend>
      <label className="flex items-center gap-3"><input type="checkbox" checked={threadEnabled}
        disabled={!draft.threads_content?.trim()} onChange={e => change({ also_threads: e.target.checked })} />一起發到 Threads</label>
      {!draft.threads_content?.trim() && <p className="text-[#4a6f77]">這篇還沒有 Threads 短版</p>}
      <GrowingText value={draft.threads_content || ""} disabled={busy || threadLocked}
        onChange={threads_content => change({ threads_content, ...(!threads_content.trim() ? { also_threads: false }
          : !draft.threads_content?.trim() ? { also_threads: true } : {}) })}
        onBlur={() => void save().catch(() => {})} />
      <p className={Array.from(draft.threads_content || "").length > 480 ? "text-[#a14b24]" : "text-[#4a6f77]"}>
        {Array.from(draft.threads_content || "").length} / 480 字
      </p>
      <label className="block">Threads 日期與時間（台北）<input type="datetime-local" className={field} value={taipeiInput(threadTime)}
        onChange={e => change({ threads_at: inputToIso(e.target.value) })} /></label>
      <p>Threads · {threadsStatusLabel(tq)} {tq?.status === "pending" ? taipeiLabel(tq.scheduled_at) : ""}</p>
      {tq?.status === "sent" && tq.post_url && /^https:\/\//i.test(tq.post_url) &&
        <a className={button} href={tq.post_url} target="_blank" rel="noreferrer">查看 Threads 貼文</a>}
      {tq?.status === "failed" && <p className="text-[#a14b24]">沒有發出去 · {tq.error || "請確認原因"}</p>}
      {threadChange && <p role="status" className="text-[#a14b24]">
        {threadChange === "cancel" ? "這次修改還沒套用，還沒取消，請按「取消 Threads」"
          : "這次修改還沒套用，會照原本的內容發出。請按「儲存 Threads 修改」"}
      </p>}
      {scheduled && !threadLocked && <div className="flex flex-wrap gap-2">
        {threadPending ? <>
          <button className={button} disabled={busy} onClick={() => threadAction("threads_edit")}>儲存 Threads 修改</button>
          <button className={button} disabled={busy} onClick={() => threadAction("threads_cancel")}>取消 Threads</button>
        </> : <button className={button} disabled={busy || !draft.threads_content?.trim() || !threadTime}
          onClick={() => threadAction("threads_schedule")}>只排 Threads</button>}
      </div>}
      {saveState !== "已存" && <p className="text-sm">{saveState}</p>}
    </fieldset>
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[#b9d0d3] bg-white pb-[env(safe-area-inset-bottom)] shadow-lg">
      <div className="mx-auto max-w-2xl space-y-2 p-3">
        {error && <div role="alert" className="max-h-44 overflow-auto text-[#a14b24]">
          <p>{error}</p>{hits.map((h,i) => <p key={i}>「{h.word}」出現在「{h.sentence}」· {deskHitExplanation(h)}。
            {h.forceable ? "請把這個詞換掉，或按退回重寫請 Claude 改。" : "這條不能放行。"}</p>)}
          {confirmThreads && pendingAction && <button className={button} disabled={busy} onClick={() => {
            if (window.confirm("請先到 Threads 確認沒有發出。確定重新排？"))
              void action(pendingAction.kind, { ...pendingAction.extra, confirmThreadsUnknown: true });
          }}>確認 Threads 沒有發出</button>}
          {forceAllowed && pendingAction && <button className={button} disabled={busy} onClick={() => void action(pendingAction.kind, { ...pendingAction.extra, ...(checkPlatform === "threads" ? { forceThreads: true } : { force: true }) })}>我看過了，照發</button>}
        </div>}
        {normalized !== null && <div className="max-h-44 overflow-auto"><p>檢查會修改文字</p><pre className="whitespace-pre-wrap">{normalized}</pre>
          <button className={button} onClick={() => {
            const threads = checkPlatform === "threads";
            change(threads ? { threads_content: normalized } : { content: normalized }); setNormalized(null);
            if (pendingAction) {
              const next = threads ? { ...pendingAction, extra: { ...pendingAction.extra, threads_content: normalized, acceptThreadsNormalized: true } }
                : continueDeskAction(pendingAction, normalized);
              void action(next.kind, next.extra);
            } }}>接受修改並繼續</button>
          <button className={button} onClick={() => setNormalized(null)}>保留原稿</button></div>}
        {notice && <div role="status">{notice} {undo && <button className={button} disabled={busy} onClick={runUndo}>復原</button>}</div>}
        {!readOnly && <div className="flex gap-2">
          {scheduled && draft.queue?.status === "pending" ? <button disabled={busy} className={button + " flex-1"} onClick={() => void action("cancel")}>取消排程</button> :
            !scheduled ? <button disabled={busy || imageBusy} className={button + " flex-1"} onClick={rework}>退回重寫</button> : null}
          <button className={primary + " flex-1 text-sm"} disabled={busy || imageBusy || !draft.image_url || !draft.suggested_at} onClick={submitSchedule}>
            {deskScheduleAction(draft) === "edit" ? "儲存修改" : !draft.suggested_at ? "選時間後排程" :
              threadEnabled && threadTime ? "排臉書 " + taipeiLabel(draft.suggested_at).split("（")[0] + "、Threads " + taipeiLabel(threadTime).split("（")[0]
                : "排 " + taipeiLabel(draft.suggested_at)}</button>
        </div>}
      </div>
    </div>
  </>;
}
