export interface CurrentWechatPatchState {
  status: string;
  draft_media_id: string | null;
}

export type WechatArticlePatchDecision =
  | { ok: true; patch: Record<string, unknown> }
  | { ok: false; error: string; status: 400 | 409 };

/** 前端可寫欄位白名單；草稿箱 media_id 與 in_draft_box 只由伺服器流程寫入。 */
export function buildWechatArticlePatch(body: Record<string, unknown>, current: CurrentWechatPatchState): WechatArticlePatchDecision {
  if (current.status === "sending") return { ok: false, error: "文章正在送出，暂时不能修改", status: 409 };
  if (body.body !== undefined && !Array.isArray(body.body)) return { ok: false, error: "正文区块格式无效", status: 400 };
  if (body.planned_at !== undefined && body.planned_at !== null && (typeof body.planned_at !== "string" || Number.isNaN(Date.parse(body.planned_at)))) {
    return { ok: false, error: "预定时间格式无效，请使用 ISO 时间", status: 400 };
  }
  if (body.status === "in_draft_box" || body.status === "unknown" || body.draft_media_id !== undefined && body.draft_media_id !== null) {
    return { ok: false, error: "草稿箱状态与 media_id 只能由服务器流程确认", status: 409 };
  }
  if (body.status !== undefined && body.status !== "draft" && body.status !== "failed") {
    return { ok: false, error: "不允许的文章状态", status: 400 };
  }
  const patch: Record<string, unknown> = {};
  for (const key of ["topic", "title", "digest", "body", "cover_url", "cover_prompt", "planned_at"] as const) {
    if (key in body) patch[key] = body[key];
  }
  if (body.status === "draft" || body.status === "failed") patch.status = body.status;
  if (body.status === "draft" && body.draft_media_id === null) patch.draft_media_id = null;
  if (typeof body.last_error === "string" || body.last_error === null) patch.last_error = body.last_error;
  return { ok: true, patch };
}
