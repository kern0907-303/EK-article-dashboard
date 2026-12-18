"use client";

import { useState } from "react";

export interface ArticleReviewPanelProps {
  originalText?: string | null;
  changes?: Array<{ original: string; reason: string; revised: string }> | null;
  needsConfirm?: string[] | null;
  status?: "成功" | "失敗" | "無效" | string | null;
  onRestore?: () => void;
}
export default function ArticleReviewPanel({ originalText, changes, needsConfirm, status, onRestore }: ArticleReviewPanelProps) {
  const [message, setMessage] = useState("");
  const list = Array.isArray(changes) ? changes : [];
  const reminders = Array.isArray(needsConfirm) ? needsConfirm : [];
  if (!status && !list.length && !reminders.length) return null;

  const restore = () => {
    if (!originalText || !onRestore) return;
    onRestore();
    setMessage("已改回原文，請按儲存確認。");
  };

  return (
    <details className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 text-[11px]" open={status === "失敗" || status === "無效"}>
      <summary className="cursor-pointer list-none font-bold text-violet-200">
        去 AI 味審稿{status ? `｜${status}` : ""}（改了 {list.length} 處{status === "無效" ? "，已退回原文" : ""}）
      </summary>
      <div className="mt-3 space-y-3">
        {status === "失敗" && <p className="text-amber-200">審稿沒有完成，已保留原文，流水線不受影響。</p>}
        {list.length > 0 && (
          <div className="space-y-2">
            {list.map((item, index) => (
              <div key={`${item.original}-${index}`} className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <p className="text-slate-400">原句：{item.original || "（移除的編輯標記）"}</p>
                <p className="mt-1 text-slate-500">原因：{item.reason}</p>
                <p className="mt-1 text-emerald-200">改成：{item.revised || "（刪除）"}</p>
              </div>
            ))}
          </div>
        )}
        {reminders.length > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-200">
            <b>需要確認的事</b>
            {reminders.map((item, index) => <p key={`${item}-${index}`} className="mt-1">・{item}</p>)}
          </div>
        )}
        {originalText && onRestore && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={restore} className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-bold text-slate-200 transition hover:bg-slate-800">改回原文</button>
            {message && <span role="status" className="text-emerald-300">{message}</span>}
          </div>
        )}
      </div>
    </details>
  );
}
