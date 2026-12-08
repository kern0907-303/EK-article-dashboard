"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

interface SeedPerformanceRow {
  id: string;
  brand: "abl" | "nas" | "i8";
  structureType: string;
  threads: { postId: string; publishedAt: string; views72h: number | null; readerReplies: number | null; latestViews: number | null };
  facebook: { postId: string | null; status: string; scheduledAt: string | null; sentAt: string | null; views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null };
  createdAt: string;
}

const fmt = (value: number | null) => value === null ? "—" : value.toLocaleString("zh-TW");
const fmtDate = (value: string | null) => value ? new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "—";
const fbStatus = (status: string) => ({ draft: "草稿待排", scheduled: "已排程", pending: "待發佈", sending: "發送中", sent: "已發佈", partial: "部分成功", failed: "失敗", cancelled: "已取消", test: "測試" }[status] || status);

export default function ThreadsSeedPerformance({ brand }: { brand: "abl" | "nas" | "i8" }) {
  const [rows, setRows] = useState<SeedPerformanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/threads/seeds/performance", { cache: "no-store" });
      const json = await response.json() as { success: boolean; rows?: SeedPerformanceRow[]; error?: string };
      if (!json.success) throw new Error(json.error || "讀取失敗");
      setRows((json.rows || []).filter((row) => row.brand === brand));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "讀取失敗");
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div>
          <h4 className="text-xs font-bold text-slate-300">Threads 種子 → FB</h4>
          <p className="text-[10px] text-slate-500 mt-0.5">Threads 以發文後約 72 小時快照判斷；FB 數字取最新快照。空白代表尚未取得。</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-800 text-slate-300 disabled:opacity-50">
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} 更新
        </button>
      </div>
      {error ? (
        <div className="text-[11px] text-amber-300 bg-amber-500/5 border border-amber-500/30 rounded-lg px-3 py-2">讀取種子成效失敗：{error}</div>
      ) : loading && rows.length === 0 ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-4"><Loader2 className="w-3.5 h-3.5 animate-spin" />載入中…</div>
      ) : rows.length === 0 ? (
        <div className="text-xs text-slate-500">這個品牌目前沒有已建立的 Threads 種子。</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-[11px] text-slate-300">
            <thead className="bg-slate-900/70 text-slate-500">
              <tr>
                <th className="text-left px-3 py-2">Threads 發文</th>
                <th className="text-left px-3 py-2">結構型</th>
                <th className="text-right px-3 py-2">72 小時觀看</th>
                <th className="text-right px-3 py-2">讀者留言</th>
                <th className="text-left px-3 py-2">FB 狀態／發文</th>
                <th className="text-right px-3 py-2">FB 觀看</th>
                <th className="text-right px-3 py-2">觸及</th>
                <th className="text-right px-3 py-2">讚／留言／分享</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-800/70 align-top">
                  <td className="px-3 py-2 whitespace-nowrap">
                    <div>{fmtDate(row.threads.publishedAt)}</div>
                    <div className="text-[10px] text-slate-500 font-mono">{row.threads.postId}</div>
                  </td>
                  <td className="px-3 py-2">{row.structureType}</td>
                  <td className="px-3 py-2 text-right">{fmt(row.threads.views72h)}</td>
                  <td className="px-3 py-2 text-right">{fmt(row.threads.readerReplies)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <div>{fbStatus(row.facebook.status)}</div>
                    <div className="text-[10px] text-slate-500">{fmtDate(row.facebook.sentAt || row.facebook.scheduledAt)}</div>
                    {row.facebook.postId && <div className="text-[10px] text-slate-500 font-mono">{row.facebook.postId}</div>}
                  </td>
                  <td className="px-3 py-2 text-right">{fmt(row.facebook.views)}</td>
                  <td className="px-3 py-2 text-right">{fmt(row.facebook.reach)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{fmt(row.facebook.likes)} / {fmt(row.facebook.comments)} / {fmt(row.facebook.shares)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
