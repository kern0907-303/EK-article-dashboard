import { NextRequest, NextResponse } from "next/server";
import { AUTO_PIPELINE_ENABLED, isPublishedQueueStatus, PIPELINE_MAX_BATCH_SIZE, parsePipelineBatch, reviewedAfterPipelineEdit, type BatchSource, type PipelineEntry } from "@/lib/auto-pipeline";
import { getSupabaseEnv, supabaseHeaders } from "@/lib/publish-queue";
import { makeBatchRow, makeJobRow, pipelineDb } from "@/lib/auto-pipeline-server";
import { blockingIssues, checkGenreText } from "@/lib/genre-check";
import { PROMPT_VERSION } from "@/data/skills/genres";
import { scheduleManualJob } from "@/lib/auto-pipeline-schedule";
import { enforceCopyRules } from "@/lib/quality-gate";
import { firstLine, makeCardUrl } from "@/lib/auto-generate";
import { existingDerivatives, markDerivativesStale } from "@/data/skills/derivative-sync";
import { isStoryModeEnabled, isWeeklyResearchBatch, mergeStoryExperiment, selectStoryEntries, type StorySelection } from "@/data/skills/story-craft";
import { nextStoryScheduleSlot, type StoryOccupiedSlot } from "@/lib/story-schedule";

const STORY_ATTENTION_URL = "https://ek-article-dashboard.onrender.com/needs-attention?jobId=";

function disabled() {
  return NextResponse.json({ error: "自動流水線尚未啟用。設定 AUTO_PIPELINE_ENABLED=true 後才會啟用。", enabled: false }, { status: 404 });
}

async function addNoticeForStory(batchId: string, text: string) {
  const batches = await pipelineDb<any[]>("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}&select=id,notification_items`);
  const batch = batches[0];
  if (!batch) return;
  const items = Array.isArray(batch.notification_items) ? batch.notification_items : [];
  items.push(text);
  await pipelineDb("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}`, { method: "PATCH", body: JSON.stringify({ notification_items: items, status: "attention", updated_at: new Date().toISOString() }) });
}

async function notifyStory(text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 3900) }),
  });
}

export async function GET(req: NextRequest) {
  if (!AUTO_PIPELINE_ENABLED) return disabled();
  try {
    const view = req.nextUrl.searchParams.get("view");
    if (view === "enabled") return NextResponse.json({ enabled: true });
    if (view === "active") {
      const jobs = await pipelineDb<any[]>("auto_pipeline_jobs",
        "status=in.(pending,generating,optimizing)&select=id,status,current_step,updated_at,queue_id&order=id.asc&limit=200");
      const ids = [...new Set(jobs.map((j) => j.queue_id).filter(Boolean))] as string[];
      const statuses = new Map<string, string>();
      for (let i = 0; i < ids.length; i += 80) {
        const rows = await pipelineDb<any[]>("publish_queue",
          `id=in.(${ids.slice(i, i + 80).map(encodeURIComponent).join(",")})&select=id,status`);
        for (const row of rows) statuses.set(row.id, row.status);
      }
      return NextResponse.json({ enabled: true, jobs: jobs.map((j) => ({
        ...j, queue_status: j.queue_id ? statuses.get(j.queue_id) || null : null,
      })) });
    }
    const [batches, jobs] = await Promise.all([
      pipelineDb<any[]>("auto_pipeline_batches", "order=created_at.desc&limit=50"),
      pipelineDb<any[]>("auto_pipeline_jobs", "order=created_at.desc&limit=200"),
    ]);
    // 把已排程貼文附的圖卡網址帶回來，讓畫面能預覽
    const queueIds = [...new Set(jobs.map((job: any) => job.queue_id).filter(Boolean))];
    const cardByQueue = new Map<string, string>();
    // 排程列的狀態一起帶回來：已發佈的文章在流水線頁不再顯示（2026-11-13 艾瑞克的要求）
    const statusByQueue = new Map<string, string>();
    if (queueIds.length) {
      try {
        const queued = await pipelineDb<any[]>("publish_queue", `id=in.(${queueIds.map((id: string) => encodeURIComponent(id)).join(",")})&select=id,image_url,status`);
        for (const row of queued) {
          if (row.image_url) cardByQueue.set(row.id, row.image_url);
          if (row.status) statusByQueue.set(row.id, String(row.status));
        }
      } catch {}
    }
    const jobsWithCards = jobs.map((job: any) => {
      const queueStatus = job.queue_id ? statusByQueue.get(job.queue_id) || null : null;
      return { ...job, card_url: job.queue_id ? cardByQueue.get(job.queue_id) || null : null, queue_status: queueStatus, published: isPublishedQueueStatus(queueStatus) };
    });
    return NextResponse.json({ enabled: true, batches, jobs: jobsWithCards });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "讀取流水線失敗" }, { status: 500 });
  }
}

/** 預覽已在瀏覽器完成；僅此明確確認請求會建立批次資料。 */
export async function POST(req: NextRequest) {
  if (!AUTO_PIPELINE_ENABLED) return disabled();
  try {
    const body = await req.json();
    const source = body.source as BatchSource;
    const entries = body.entries as PipelineEntry[];
    const projectId = typeof body.projectId === "string" ? body.projectId : null;
    if (!["manual", "file", "research"].includes(source) || !Array.isArray(entries) || entries.length < 1 || entries.length > PIPELINE_MAX_BATCH_SIZE) {
      return NextResponse.json({ error: `批次資料無效；單批需為 1 到 ${PIPELINE_MAX_BATCH_SIZE} 篇。` }, { status: 400 });
    }
    if (entries.some((entry) => !entry.brandId || !entry.prompt?.trim() || entry.warning?.some((warning) => warning !== "缺少日期"))) {
      return NextResponse.json({ error: "每篇都必須補齊品牌與提示詞，日期格式錯誤需先修正。" }, { status: 400 });
    }
    const env = getSupabaseEnv();
    if (!env) return NextResponse.json({ error: "後台未設定 Supabase 連線資訊" }, { status: 500 });
    const batchRows = await pipelineDb<any[]>("auto_pipeline_batches", "", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(makeBatchRow(source)) });
    const batch = batchRows[0];
    const weeklyStory = isStoryModeEnabled() && isWeeklyResearchBatch(source, String(batch.created_at || new Date().toISOString()));
    const selected = weeklyStory ? selectStoryEntries(entries) : [];
    const selectedByIndex = new Map(selected.map((item, index) => [entries.indexOf(item.entry), { selected: true as const, reason: item.reason, technique: item.technique, original_scheduled_at: item.entry.scheduledAt || null, confirm_status: "pending" as const, feedback: "", source_prompt: item.entry.prompt }]));
    const rows = entries.map((entry, index) => makeJobRow(batch.id, entry, projectId, selectedByIndex.get(index) || null));
    const jobs = await pipelineDb<any[]>("auto_pipeline_jobs", "", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(rows) });
    return NextResponse.json({ success: true, batch, jobs });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "建立批次失敗" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!AUTO_PIPELINE_ENABLED) return disabled();
  try {
    const { id, batchId, action, content, schedule, scheduledAt, force } = await req.json();
    if (typeof id !== "string" && typeof batchId !== "string") return NextResponse.json({ error: "缺少任務或批次 ID" }, { status: 400 });
    const env = getSupabaseEnv();
    if (!env) return NextResponse.json({ error: "後台未設定 Supabase 連線資訊" }, { status: 500 });
    if (action === "reviewed" && typeof id === "string") {
      const jobs = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}&status=eq.scheduled`, {
        method: "PATCH", body: JSON.stringify({ reviewed: true, updated_at: new Date().toISOString() }),
      });
      if (!jobs.length) return NextResponse.json({ error: "找不到可標記審稿的任務" }, { status: 404 });
      return NextResponse.json({ success: true, job: jobs[0] });
    }
    if (["story_approve", "story_rewrite", "story_normal"].includes(String(action)) && typeof id === "string") {
      const currentRows = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}&select=*`);
      const current = currentRows[0];
      const story = current?.experiment_json?.story as StorySelection | undefined;
      if (!current || !story?.selected) return NextResponse.json({ error: "找不到待確認的故事稿" }, { status: 404 });
      if (current.status !== "manual" || current.queue_id) return NextResponse.json({ error: "這篇已不是待確認狀態" }, { status: 409 });
      if (action === "story_rewrite" || action === "story_normal") {
        const feedbackText = typeof content === "string" ? content.trim() : "";
        const nextStory: StorySelection = { ...story, selected: action === "story_rewrite", confirm_status: action === "story_rewrite" ? "rewrite_requested" : "normal_requested", feedback: feedbackText };
        await pipelineDb("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}&status=eq.manual&queue_id=is.null`, { method: "PATCH", body: JSON.stringify({ status: "pending", current_step: action === "story_rewrite" ? "收到退回意見，等待故事稿重寫" : "改用一般寫法，等待重新生成", draft_content: null, error_reason: feedbackText || null, experiment_json: mergeStoryExperiment(current.experiment_json, nextStory), updated_at: new Date().toISOString() }) });
        return NextResponse.json({ success: true, status: "pending" });
      }
      const gate = enforceCopyRules(String(current.draft_content || ""), "facebook");
      if (gate.blockers.length) return NextResponse.json({ error: "故事稿仍有品管阻擋項目，請先修改。", violations: gate.blockers.map((item) => item.message) }, { status: 422 });
      const start = new Date();
      const end = new Date(start.getTime() + 8 * 86400000);
      const queueRows = await pipelineDb<any[]>("publish_queue", `brand_id=eq.${encodeURIComponent(String(current.brand_id))}&scheduled_at=gte.${encodeURIComponent(start.toISOString())}&scheduled_at=lt.${encodeURIComponent(end.toISOString())}&status=not.in.(cancelled,failed)&select=brand_id,scheduled_at&limit=500`);
      const jobRows = await pipelineDb<any[]>("auto_pipeline_jobs", `brand_id=eq.${encodeURIComponent(String(current.brand_id))}&scheduled_at=gte.${encodeURIComponent(start.toISOString())}&scheduled_at=lt.${encodeURIComponent(end.toISOString())}&status=in.(scheduled,optimizing)&select=brand_id,scheduled_at&limit=500`);
      const occupied: StoryOccupiedSlot[] = [...queueRows, ...jobRows].filter((row) => row.scheduled_at).map((row) => ({ brandId: String(row.brand_id || current.brand_id), scheduledAt: String(row.scheduled_at) }));
      const slot = nextStoryScheduleSlot({ brandId: String(current.brand_id), originalScheduledAt: story.original_scheduled_at, now: start, occupied });
      if (!slot) {
        await pipelineDb("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ error_reason: "本週時段已滿，故事稿留在待確認，不排到下週", experiment_json: mergeStoryExperiment(current.experiment_json, { ...story, confirm_status: "pending" }), updated_at: new Date().toISOString() }) });
        const notice = `${String(current.brand_id).toUpperCase()} 故事稿 ${id}：本週時段已滿，仍待 Erick 確認，不會排到下週。\n${STORY_ATTENTION_URL}${encodeURIComponent(id)}`;
        await addNoticeForStory(current.batch_id, notice);
        try { await notifyStory(notice); } catch { /* Telegram 失敗不影響狀態 */ }
        return NextResponse.json({ success: true, scheduled: false, reason: "本週時段已滿" });
      }
      const outcome = await scheduleManualJob(current, gate.text, slot);
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
      const updatedStory = { ...story, confirm_status: "approved" as const, feedback: "" };
      const rows = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ experiment_json: mergeStoryExperiment(current.experiment_json, updatedStory), current_step: "故事稿已確認並排程", updated_at: new Date().toISOString() }) });
      return NextResponse.json({ success: true, scheduled: true, queueId: outcome.queueId, scheduledAt: slot, job: rows[0] });
    }
    if (action === "edit" && typeof id === "string") {
      let updatedContent = typeof content === "string" ? content : "";
      if (!updatedContent.trim()) return NextResponse.json({ error: "文案不可空白" }, { status: 400 });
      const currentRows = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}&select=*`);
      const current = currentRows[0];
      if (!current || !["scheduled", "manual"].includes(current.status)) return NextResponse.json({ error: "此狀態不可編輯" }, { status: 409 });
      const checked = checkGenreText(updatedContent, { genre: "breakdown", funnel: "warm", prompt_version: PROMPT_VERSION }, "facebook", current.brand_id);
      // force：你確認可以用的詞（可強制的命中）放行；醫療宣稱等不可強制的永遠擋
      const issues = blockingIssues(checked).filter((issue) => !(force === true && issue.forceable === true));
      const warnings = checked.filter((item) => item.level === "warn").map((item) => item.message);
      const negatedHits = checked.guardrailHits.filter((hit) => hit.negated);
      if (negatedHits.length) {
        console.info("[auto-pipeline] edited draft guardrail negation pass", JSON.stringify(negatedHits.map(({ word, sentence, category }) => ({ word, sentence, category }))));
      }
      if (issues.length) return NextResponse.json({ error: "文案仍有阻擋項目，修正後再儲存。", violations: issues.map((item) => item.message), warnings, guardrailHits: checked.guardrailHits }, { status: 422 });
      // 手動改稿也要接上：標題變了圖卡要重做，內容變了衍生稿要標成待同步。
      // 少了這兩步，發出去的圖卡還是舊標題，官網與社群還是舊內容。
      const contentChanged = String(current.draft_content || "") !== updatedContent;
      const titleChanged = firstLine(String(current.draft_content || "")) !== firstLine(updatedContent);
      const editNotes: string[] = [];
      if (current.queue_id) {
        const queuePatch: Record<string, unknown> = { content: updatedContent, updated_at: new Date().toISOString() };
        if (titleChanged) {
          const card = await makeCardUrl(String(current.brand_id), updatedContent);
          if (card.url) { queuePatch.image_url = card.url; editNotes.push("標題變了，已重做標題圖卡。"); }
          else editNotes.push(`標題變了但圖卡重做失敗，沿用舊圖：${String(card.error || "").slice(0, 120)}`);
        }
        const queueRes = await fetch(`${env.url}/rest/v1/publish_queue?id=eq.${encodeURIComponent(current.queue_id)}&source=eq.auto_pipeline&status=eq.pending`, {
          method: "PATCH", headers: supabaseHeaders(env.key, { Prefer: "return=representation" }),
          body: JSON.stringify(queuePatch),
        });
        if (!queueRes.ok) throw new Error(`更新排程文案失敗（${queueRes.status}）`);
        const queueRows = await queueRes.json();
        if (!Array.isArray(queueRows) || !queueRows.length) return NextResponse.json({ error: "排程已進入派發或完成，無法再修改" }, { status: 409 });
      }
      const stalePlatforms = existingDerivatives(current.social_results, !!current.queue_id);
      const hadDerivatives = stalePlatforms.length > 0;
      let priorSocial: Record<string, unknown> = {};
      if (contentChanged && hadDerivatives) {
        priorSocial = markDerivativesStale(current.social_results, !!current.queue_id);
        editNotes.push("主稿改了，官網、IG、Threads 還是舊內容，請在待處理中心按同步。");
      }
      // 手動待處理的任務：改完要直接排程發佈（一個動作完成，不再停在已儲存）
      let scheduledNow: { queueId: string; cardNote: string } | null = null;
      if (schedule === true && !current.queue_id) {
        if (current.status !== "manual") return NextResponse.json({ error: "只有「待人工處理」的任務可以直接排程" }, { status: 409 });
        const gate = enforceCopyRules(updatedContent, "facebook");
        if (gate.blockers.length) return NextResponse.json({ error: "文案仍有品管阻擋項目，修正後再排程。", violations: gate.blockers.map((item) => item.message), warnings, guardrailHits: checked.guardrailHits }, { status: 422 });
        const outcome = await scheduleManualJob(current, gate.text, typeof scheduledAt === "string" && scheduledAt ? scheduledAt : null);
        if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
        scheduledNow = { queueId: outcome.queueId, cardNote: outcome.cardNote };
        updatedContent = gate.text;
      }
      const priorWarnings = Array.isArray(current.warnings) ? current.warnings.filter((warning: unknown) => typeof warning === "string" && warning.startsWith("發文前提醒（不在文章裡）：")) : [];
      const nextWarnings = [...new Set([...priorWarnings, ...warnings, ...editNotes])];
      // 只儲存尚未排程的草稿，不等於已完成排程或審稿；否則待處理中心會把它藏掉。
      const updated = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ draft_content: updatedContent, warnings: nextWarnings, reviewed: reviewedAfterPipelineEdit(current.queue_id, !!scheduledNow, contentChanged && hadDerivatives), ...(contentChanged && hadDerivatives ? { social_results: priorSocial } : {}), updated_at: new Date().toISOString() }) });
      return NextResponse.json({ success: true, job: updated[0], warnings, editNotes, derivativesStale: contentChanged && hadDerivatives, stalePlatforms: contentChanged && hadDerivatives ? stalePlatforms : [], guardrailHits: checked.guardrailHits, ...(scheduledNow ? { scheduled: true, queueId: scheduledNow.queueId, cardNote: scheduledNow.cardNote } : {}) });
    }
    /**
     * 重做標題圖卡。
     *
     * 為什麼需要：圖卡上印的是文章第一行。標題改了圖卡就不對了，但手改標題（含直接改資料）
     * 之後沒有任何地方可以只重做圖卡，結果發出去的圖還是舊標題。
     * 這支不呼叫 AI、不花額度，只重畫一張圖。
     */
    if (action === "remake_card" && typeof id === "string") {
      const rows = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}&select=id,brand_id,queue_id&limit=1`);
      const job = rows[0];
      if (!job) return NextResponse.json({ error: "找不到這個任務" }, { status: 404 });
      if (!job.queue_id) return NextResponse.json({ error: "這則還沒排程，沒有圖卡可以重做" }, { status: 409 });
      const queueRows = await pipelineDb<any[]>("publish_queue", `id=eq.${encodeURIComponent(job.queue_id)}&select=id,status,content,image_url&limit=1`);
      const queued = queueRows[0];
      if (!queued) return NextResponse.json({ error: "找不到排程列" }, { status: 404 });
      if (queued.status !== "pending") return NextResponse.json({ error: "排程已進入派發或完成，無法再換圖" }, { status: 409 });
      const card = await makeCardUrl(String(job.brand_id), String(queued.content || ""));
      if (!card.url) return NextResponse.json({ error: `圖卡重做失敗：${String(card.error || "沒有回傳網址")}` }, { status: 502 });
      const res = await fetch(`${env.url}/rest/v1/publish_queue?id=eq.${encodeURIComponent(job.queue_id)}&status=eq.pending`, {
        method: "PATCH", headers: supabaseHeaders(env.key, { Prefer: "return=representation" }),
        body: JSON.stringify({ image_url: card.url, updated_at: new Date().toISOString() }),
      });
      if (!res.ok) throw new Error(`更新圖卡網址失敗（${res.status}）`);
      const updated = await res.json();
      if (!Array.isArray(updated) || !updated.length) return NextResponse.json({ error: "排程在更新前已進入派發" }, { status: 409 });
      return NextResponse.json({ success: true, imageUrl: card.url, previousImageUrl: queued.image_url || null, title: firstLine(String(queued.content || "")) });
    }
    if (action !== "cancel") return NextResponse.json({ error: "不支援的操作" }, { status: 400 });
    const filter = typeof id === "string" ? `id=eq.${encodeURIComponent(id)}` : `batch_id=eq.${encodeURIComponent(batchId)}`;
    const jobs = await pipelineDb<any[]>("auto_pipeline_jobs", `${filter}&status=in.(pending,generating,optimizing,scheduled)`, {});
    if (!jobs.length) return NextResponse.json({ error: "沒有可取消的待處理任務" }, { status: 409 });
    const cancelled: string[] = [];
    for (const job of jobs) {
      const cancelledJob = await fetch(`${env.url}/rest/v1/rpc/cancel_auto_pipeline_job`, {
        method: "POST", headers: supabaseHeaders(env.key), body: JSON.stringify({ p_job_id: job.id }),
      });
      if (!cancelledJob.ok) throw new Error(`撤回流水線排程失敗（${cancelledJob.status}）`);
      if (await cancelledJob.json()) cancelled.push(job.id);
    }
    return NextResponse.json({ success: true, cancelled });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "操作失敗" }, { status: 500 });
  }
}
