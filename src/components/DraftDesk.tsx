"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { firstParagraph, inputToIso, median, replaceOpening, taipeiInput, taipeiLabel, type Draft } from "@/lib/draft-desk";

type Card = Pick<Draft, "id" | "status" | "first_sentence" | "image_thumb_url" | "suggested_at"> & {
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
    request("/api/post-performance").then(d => setPosts((d.posts || []).filter((p: Post) => p.brand === "abl" && p.platform === "facebook")))
      .catch(e => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return <section className="space-y-3">
    <button className={button} onClick={load}>重新整理</button>
    {error && <p role="alert">{error}</p>}
    {!posts && !error && <p>讀取中…</p>}
    {posts && ["真實對話文", "舊的自動稿"].map(group => {
      const rows = posts.filter(p => p.group === group);
      const replies = rows.map(p => p.readerReplies).filter((v): v is number => v != null);
      return <section className={box} key={group}>
        <h2 className="text-xl font-bold">{group}</h2>
        <p className="my-2 text-[#4a6f77]">{rows.length} 篇 · 72 小時瀏覽中位數 {fmt(median(rows.map(p => p.views72h)))} · 留言 {fmt(replies.length ? replies.reduce((a,b) => a+b,0) : null)}</p>
        {group === "真實對話文" && rows.length < 6 && <p>篇數還少，先看方向</p>}
        {rows.map(p => <div className="border-t border-[#dce8e9] py-3" key={p.queueId + p.publishedAt}>
          <p className="font-semibold">{p.title || "已發布的對話文"}</p>
          <p className="text-sm text-[#4a6f77]">{taipeiLabel(p.publishedAt)} · 瀏覽 {fmt(p.views72h)} · 留言 {fmt(p.readerReplies)}</p>
          {p.commentFailed && <p className="text-[#a14b24]">貼文已發，留言沒貼上</p>}
        </div>)}
      </section>;
    })}
  </section>;
}

export default function DraftDesk({ id }: { id?: string }) {
  const [tab, setTab] = useState<Tab>("draft");
  const [cards, setCards] = useState<Card[]>([]);
  const [counts, setCounts] = useState<Partial<Record<Tab, number>>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (tab === "performance") return;
    setLoading(true); setError("");
    try {
      const data = await request("/api/desk?tab=" + tab);
      setCards(data.rows); setCounts(c => ({ ...c, [tab]: data.count }));
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, [tab]);
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("tab");
    if (initial === "scheduled" || initial === "performance") setTab(initial);
    if (!id) request("/api/desk?tab=counts").then(setCounts).catch(() => {});
  }, [id]);
  useEffect(() => { if (!id) void load(); }, [id, load]);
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
            </span>
          </Link>)}
        </>}
      </div>
    </div>
    <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-[#b9d0d3] bg-white">
      <div className="mx-auto flex max-w-2xl">
        {(["draft","scheduled","performance"] as Tab[]).map(t => <button key={t} className={"min-h-14 flex-1 font-bold " + (!id && tab === t ? "text-[#0e6b63]" : "text-[#4a6f77]")}
          onClick={() => { if (id) window.location.href = "/desk?tab=" + t; else { setCards([]); setTab(t); } }}>
          {labels[t]} {t !== "performance" && counts[t] != null ? counts[t] : ""}
        </button>)}
      </div>
    </nav>
  </main>;
}

function DraftEditor({ id }: { id: string }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = useRef<Draft | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const dirty = useRef(false);
  const [saveState, setSaveState] = useState("已存");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [scene, setScene] = useState("");
  const [showImage, setShowImage] = useState(false);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [normalized, setNormalized] = useState<string | null>(null);
  const [forceAllowed, setForceAllowed] = useState(false);
  const [force, setForce] = useState(false);
  const set = useCallback((d: Draft) => { current.current = d; setDraft(d); }, []);
  useEffect(() => { request("/api/desk/" + id).then(set).catch(e => setError(e.message)); }, [id, set]);
  const change = (values: Partial<Draft>) => {
    if (!current.current) return;
    set({ ...current.current, ...values });
    if (current.current?.status !== "scheduled") { dirty.current = true; setSaveState("等待儲存"); }
  };
  const save = useCallback(() => {
    chain.current = chain.current.catch(() => {}).then(async () => {
      const d = current.current;
      if (!d || !dirty.current || d.status === "scheduled") return;
      dirty.current = false; setSaveState("儲存中");
      try {
        const saved = await request("/api/desk/" + id, json("PATCH", {
          revision: d.revision, content: d.content, opening_index: d.opening_index, image_url: d.image_url,
          image_thumb_url: d.image_thumb_url, candidate_image_url: d.candidate_image_url,
          candidate_thumb_url: d.candidate_thumb_url, suggested_at: d.suggested_at, also_website: d.also_website, rework_note: d.rework_note,
        })) as Draft;
        if (current.current === d) set({ ...d, revision: saved.revision, opening_reference: saved.opening_reference });
        else if (current.current) set({ ...current.current, revision: saved.revision });
        setSaveState(dirty.current ? "等待儲存" : "已存");
      } catch (e) { dirty.current = true; setSaveState("沒存到，再試一次"); setError((e as Error).message); throw e; }
    });
    return chain.current;
  }, [id, set]);
  useEffect(() => {
    if (!draft || draft.status === "scheduled" || !dirty.current) return;
    const timer = setTimeout(() => { void save().catch(() => {}); }, 2000);
    return () => clearTimeout(timer);
  }, [draft, save]);
  const action = async (kind: string, extra: Record<string, unknown> = {}) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await save();
      const d = current.current!;
      const data = await request("/api/desk/" + id, json("POST", {
        action: kind, revision: d.revision, content: d.content, image_url: d.image_url,
        image_thumb_url: d.image_thumb_url, opening_index: d.opening_index, at: d.suggested_at,
        also_website: d.also_website, force, ...extra,
      }));
      if (data.draft) set({ ...data.draft, queue: null });
      else if (data.id) set(data);
      else if (kind === "validate") { setNormalized(data.content); return; }
      dirty.current = false; setSaveState("已存");
      if (kind === "rework") setNotice("已記下。到討論串說『稿件台有退回』，Claude 就會重寫");
      else setNotice("操作完成");
      setForce(false); setForceAllowed(false);
    } catch (e) {
      const err = e as Error & { details?: { normalized?: string; canForce?: boolean; hits?: unknown; suggestion?: string; context?: unknown; websitePublished?: boolean } };
      setError(err.message + (err.details?.websitePublished ? "。官網已公開，臉書還沒排" : "") +
        (err.details?.suggestion ? "。建議：" + err.details.suggestion : "") +
        (err.details?.context ? "。位置：" + JSON.stringify(err.details.context) : ""));
      if (err.details?.normalized) setNormalized(err.details.normalized);
      setForceAllowed(err.details?.canForce === true);
    } finally { setBusy(false); }
  };
  const imageAction = async (file?: File) => {
    setBusy(true); setError("");
    try {
      let result;
      if (file) {
        const form = new FormData(); form.set("file", file);
        result = await request("/api/desk/" + id + "/image", { method: "POST", body: form });
        change({ candidate_image_url: result.image_url, candidate_thumb_url: result.image_thumb_url });
      } else {
        await save();
        result = await request("/api/desk/" + id + "/image", json("POST", { action: "generate", scene }));
        set(result);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  if (!draft) return <><Link href="/desk" className={button}>返回清單</Link><p role="alert">{error || "讀取中…"}</p></>;
  const scheduled = draft.status === "scheduled";
  const failed = draft.queue?.status === "failed";
  const unknown = failed && draft.queue?.error?.includes("發送結果不明");
  const chooseOpening = (index: number) => {
    const opening = draft.openings[index]; if (!opening) return;
    if (firstParagraph(draft.content) !== firstParagraph(draft.opening_reference || "") &&
        !window.confirm("第一段已改過，要用選擇的開頭取代嗎？")) return;
    change({ content: replaceOpening(draft.content, opening), opening_index: index, opening_reference: opening });
  };
  const submitSchedule = () => {
    if (scheduled && draft.also_website && draft.website_payload_hash) {
      const sync = window.confirm("官網那篇要不要一起改？");
      void action("edit", { syncWebsite: sync }); return;
    }
    if (unknown && !window.confirm("請先到粉專確認沒有發出去。確定重新排？")) return;
    void action(scheduled && !failed ? "edit" : "schedule", { confirmUnknown: !!unknown });
  };
  return <>
    <Link href="/desk" className={button}>返回清單</Link>
    {error && <div role="alert" className={box + " text-[#a14b24]"}>{error}
      {forceAllowed && <button className={button} onClick={() => { setForce(true); setForceAllowed(false); }}>我看過了，照發</button>}
    </div>}
    {normalized !== null && <div className={box}><h2 className="font-bold">檢查會修改文字</h2>
      <pre className="whitespace-pre-wrap text-base">{normalized}</pre>
      <button className={button} onClick={() => { change({ content: normalized }); setNormalized(null); }}>接受修改</button>
      <button className={button} onClick={() => setNormalized(null)}>保留原稿</button></div>}
    {notice && <div className={box}>{notice} {draft.status === "rework" && <button className={button}
      onClick={() => void navigator.clipboard.writeText("稿件台有退回")}>複製這句</button>}</div>}
    <section className={box + " space-y-3"}>
      {draft.image_url ? <img src={draft.image_url} alt="配圖" className="mx-auto max-h-96 rounded-xl object-contain" /> : <p>尚未放圖</p>}
      <button className={button} onClick={() => { setScene(draft.image_scene || ""); setShowImage(!showImage); }}>換一張圖</button>
      {showImage && <div className="space-y-3">
        <label>中文畫面描述<textarea className={field} value={scene} onChange={e => setScene(e.target.value)} /></label>
        <button className={primary} disabled={busy || !scene.trim()} onClick={() => {
          if (window.confirm("照這個畫會使用付費圖片服務，確定產生？")) void imageAction();
        }}>照這個畫</button>
        <label className="block">從相簿上傳<input type="file" accept="image/*" className="block w-full" onChange={e => { const f = e.target.files?.[0]; if (f) void imageAction(f); }} /></label>
      </div>}
      {draft.candidate_image_url && <div className="space-y-2"><img src={draft.candidate_image_url} alt="候選圖" className="max-h-72 rounded-xl" />
        <button className={button} onClick={() => change({ image_url: draft.candidate_image_url, image_thumb_url: draft.candidate_thumb_url, candidate_image_url: null, candidate_thumb_url: null })}>用這張</button></div>}
    </section>
    <section className={box + " space-y-3"}>
      <h2 className="text-xl font-bold">開頭選一個</h2>
      {draft.openings.length ? draft.openings.map((opening, index) => <button key={index} className={button + " w-full text-left"} onClick={() => chooseOpening(index)}>
        {index + 1}. {opening}{draft.opening_index === index ? " ✓" : ""}</button>) : <p>尚未提供其他開頭</p>}
    </section>
    <section className={box + " space-y-3"}>
      <h2 className="text-xl font-bold">全文</h2>
      <textarea className={field} rows={Math.max(8, Math.ceil(draft.content.length / 18))} value={draft.content}
        onChange={e => change({ content: e.target.value })} onBlur={() => { if (!scheduled) void save().catch(() => {}); }} />
      {!scheduled && <button className={button} onClick={() => void save().catch(() => {})}>{saveState}</button>}
      <p className="text-[#4a6f77]">來源 · {draft.source_note || "尚未填寫"}</p>
      <label className="block">要我重寫的話，寫哪裡不對
        <textarea className={field} value={note} onChange={e => setNote(e.target.value)} /></label>
      <label className="block">日期與時間（台北）
        <input type="datetime-local" className={field} value={taipeiInput(draft.suggested_at)}
          onChange={e => change({ suggested_at: inputToIso(e.target.value) })} /></label>
      {draft.suggested_at && <p>{taipeiLabel(draft.suggested_at)}</p>}
      <label className="flex items-center gap-3"><input type="checkbox" checked={draft.also_website} onChange={e => change({ also_website: e.target.checked })} />同時放上官網</label>
      <p className="text-sm text-[#4a6f77]">勾了會在排程時立刻公開在官網，比臉書早。首則留言會連到官網這篇。</p>
      {!draft.image_url && <p>先放一張圖</p>}
      {scheduled && !draft.queue && <p>找不到排程，請重新排</p>}
      {failed && <p>沒有發出去 · {draft.queue?.error || "請確認原因"}</p>}
      {unknown && <p>請先到粉專確認是否已發出。</p>}
      <div className="flex flex-wrap gap-2">
        {!scheduled && <button disabled={busy} className={button} onClick={() => {
          if (note.trim() || window.confirm("還沒有寫原因，仍要退回嗎？")) void action("rework", { note });
        }}>退回重寫</button>}
        {scheduled && draft.queue?.status === "pending" && <button disabled={busy} className={button} onClick={() => void action("cancel")}>取消排程</button>}
        {draft.status === "rework" && <button className={button} disabled={busy} onClick={() => void action("undo_rework")}>復原退回</button>}
        {unknown && <button className={button} disabled={busy} onClick={() => void action("archive_unknown", { confirmUnknown: true })}>已經發出去了</button>}
        <button className={primary} disabled={busy || !draft.image_url || !draft.suggested_at}
          onClick={submitSchedule}>{unknown ? "粉專上沒有，重新排" : scheduled && !failed ? "儲存修改" :
            draft.suggested_at ? "排 " + taipeiLabel(draft.suggested_at) : "選時間後排程"}</button>
      </div>
    </section>
  </>;
}
