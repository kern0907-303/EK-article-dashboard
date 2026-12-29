import { readFunnelFromPrompt } from "@/data/brands/conversion";
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDefaultFacebookPage } from "@/lib/facebook-pages";
import { AUTO_PIPELINE_ENABLED, isSafeToSchedule } from "@/lib/auto-pipeline";
import { getSupabaseEnv, isQueueEnabled, supabaseHeaders } from "@/lib/publish-queue";
import { pipelineDb } from "@/lib/auto-pipeline-server";
import { runAutoRedo } from "@/lib/auto-redo";
import { isMultiplatformEnabled, runMultiplatform, summarize } from "@/lib/auto-multiplatform";
import { resolveExperimentArm, type ExperimentAssignment } from "@/lib/experiment-server";
import { getProjectGuidelines } from "@/lib/projects-server";
import { amplifierNote, structureNote, brandNameOf, generateFacebookDraft, makeCardUrl, recentNumerologyHistory, recentStyleHistory, rulesVersionNote } from "@/lib/auto-generate";
import { buildNumerologyJobPrompt, explicitNumerology, pickFactItem, pickNumerologyStructure, shouldUseNumerology } from "@/data/skills/numerology-compare";
import { cancelDuplicateSocialRows } from "@/lib/social-dedupe-server";
import { readRecipeGroup, RECIPE_GROUP_NEW } from "@/data/skills/recipe-genres";
import { isStoryModeEnabled, mergeStoryExperiment, type StorySelection } from "@/data/skills/story-craft";
import { findMovieCard } from "@/data/skills/movie-cards";
import { recommendMovies } from "@/lib/movie-recommender";

const STORY_ATTENTION_URL = "https://ek-article-dashboard.onrender.com/needs-attention?jobId=";

function authorized(req: NextRequest): boolean {
  const secret = process.env.AUTO_PIPELINE_CRON_SECRET || "";
  const received = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  return !!secret && received.length === secret.length && timingSafeEqual(Buffer.from(received), Buffer.from(secret));
}

async function updateJob(id: string, fields: Record<string, unknown>, expectedStatus?: string) {
  const statusFilter = expectedStatus ? `&status=eq.${encodeURIComponent(expectedStatus)}` : "";
  const rows = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(id)}${statusFilter}`, {
    method: "PATCH", body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
  return rows.length > 0;
}

async function retryOnce<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (first) {
    try { return await work(); }
    catch (second) { throw new Error(second instanceof Error ? second.message : String(second || first)); }
  }
}

async function recentD8MovieIds(brandId: string): Promise<string[]> {
  try {
    const rows = await pipelineDb<Array<{ experiment_json?: unknown }>>(
      "auto_pipeline_jobs",
      `brand_id=eq.${encodeURIComponent(brandId)}&select=experiment_json,created_at&order=created_at.desc&limit=40`,
    );
    return rows.map((row) => {
      const value = row.experiment_json && typeof row.experiment_json === "object" ? row.experiment_json as Record<string, unknown> : {};
      const meta = value.flow_structure_meta && typeof value.flow_structure_meta === "object" ? value.flow_structure_meta as Record<string, unknown> : {};
      return String(meta.id || "").toUpperCase() === "D8" ? String(value.movie_card_id || "").toUpperCase() : "";
    }).filter(Boolean).slice(0, 4);
  } catch { return []; }
}

async function addNotice(batchId: string, text: string) {
  const batches = await pipelineDb<any[]>("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}&select=id,notification_items`);
  const current = batches[0];
  if (!current) return;
  const messages = Array.isArray(current.notification_items) ? current.notification_items : [];
  messages.push(text);
  await pipelineDb("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}`, {
    method: "PATCH", body: JSON.stringify({ notification_items: messages, status: "attention", updated_at: new Date().toISOString() }),
  });
}

async function sendBatchNotice(batchId: string) {
  const jobs = await pipelineDb<any[]>("auto_pipeline_jobs", `batch_id=eq.${encodeURIComponent(batchId)}&select=status`);
  if (jobs.some((job) => ["pending", "generating", "optimizing"].includes(job.status))) return;
  const batches = await pipelineDb<any[]>("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}&select=id,notification_items,notified_at,test_run`);
  const batch = batches[0];
  const terminal = jobs.map((job) => job.status);
  const status = terminal.includes("failed") ? "failed" : terminal.includes("manual") ? "attention" : terminal.every((state) => ["scheduled", "cancelled"].includes(state)) ? "completed" : "running";
  await pipelineDb("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}`, { method: "PATCH", body: JSON.stringify({ status, updated_at: new Date().toISOString() }) });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!batch || batch.test_run || batch.notified_at || !Array.isArray(batch.notification_items) || !batch.notification_items.length || !token || !chatId) return;
  const header = `自動流水線批次 ${batchId}\n`;
  const items = batch.notification_items.map(String);
  let body = header + items.join("\n");
  if (body.length > 3900) {
    // 一批多篇時縮短正文預覽，讓每篇稿下方的「可再改」仍然看得到。
    const budget = Math.floor((3900 - header.length) / items.length) - 1;
    body = header + items.map((item: string) => {
      if (item.length <= budget) return item;
      const footerAt = item.lastIndexOf("\n可再改：");
      const footer = footerAt >= 0 ? item.slice(footerAt) : "";
      return item.slice(0, Math.max(0, budget - footer.length - 1)) + "…" + footer;
    }).join("\n").slice(0, 3900 - header.length);
  }
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text: body }),
  });
  if (response.ok) await pipelineDb("auto_pipeline_batches", `id=eq.${encodeURIComponent(batchId)}`, {
    method: "PATCH", body: JSON.stringify({ notified_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
  });
}

/** 流水線生成 FB 主稿的說話聲音規則（編輯器的文體提示詞才有這條，流水線路徑要自己帶） */

export async function POST(req: NextRequest) {
  if (!AUTO_PIPELINE_ENABLED) return NextResponse.json({ error: "自動流水線未啟用" }, { status: 404 });
  if (!authorized(req)) return NextResponse.json({ error: "未授權" }, { status: 401 });
  const env = getSupabaseEnv();
  if (!env) return NextResponse.json({ error: "Supabase 尚未設定" }, { status: 503 });
  // 編輯 AI 退稿後被取消的 IG、Threads 自動補做一次。
  // 包在 try 裡面是故意的：復原失敗絕對不可以害主流程停掉，寧可這次沒補到，
  // 待處理中心的「有平台還沒補草稿」仍然會把它撈出來讓人看到。
  let redo: Awaited<ReturnType<typeof runAutoRedo>> = null;
  // 同一篇母文章在同一個 Threads 或 IG 帳號只能有一則：還沒發出的重複排程先取消，只留和母文章綁定的那一版。
  // 一樣包在 try 裡，清理失敗不影響主流程（資料庫的唯一索引仍會擋新的重複寫入）。
  try {
    const dedupe = await cancelDuplicateSocialRows(env);
    if (dedupe.cancelled.length) console.info("[auto-pipeline] cancelled duplicate social rows", JSON.stringify(dedupe));
  } catch (e) {
    console.warn("[auto-pipeline] duplicate social cleanup failed", e instanceof Error ? e.message : e);
  }
  try {
    redo = await runAutoRedo(env);
    if (redo) console.info("[auto-pipeline] auto redo", JSON.stringify(redo));
  } catch (e) {
    console.warn("[auto-pipeline] auto redo failed", e instanceof Error ? e.message : e);
  }
  try {
    const claimed = await fetch(`${env.url}/rest/v1/rpc/claim_auto_pipeline_job`, {
      method: "POST", headers: supabaseHeaders(env.key), body: "{}", cache: "no-store",
    });
    if (!claimed.ok) throw new Error(`認領任務失敗（${claimed.status}）`);
    const rows = await claimed.json();
    const job = Array.isArray(rows) ? rows[0] : rows;
    if (!job?.id) return NextResponse.json({ success: true, processed: false, reason: "目前沒有待處理項目或另一篇正在執行", ...(redo ? { autoRedo: redo } : {}) });

    const brandName = brandNameOf(String(job.brand_id));
    let draft = "";
    const storedStory = job.experiment_json?.story as StorySelection | undefined;
    const storyMode = isStoryModeEnabled() && storedStory?.selected && storedStory.confirm_status !== "normal_requested"
      ? { ...storedStory, material: storedStory.source_prompt || String(job.prompt), audience: "依素材判斷", claim: "", brand_rules: "沿用既有品牌紅線" }
      : undefined;
    // 成效回流實驗（EXPERIMENT_ENABLED=true 才會生效）：依預定發文日查當天的結構臂，查不到就照原流程
    let experiment: ExperimentAssignment | null = null;
    // 標題型、開場型與文體由共用核心決定，與「重新優化」走同一份規則
    const history = await recentStyleHistory(String(job.brand_id), String(job.id), job.scheduled_at ? String(job.scheduled_at) : null);
    // 屬於階段專案的題目，附上雲端的專案事實表（查不到就照原流程）
    const projectGuidelines = await getProjectGuidelines(job.project_id ? String(job.project_id) : "");
    // 數字對照（平衡空間，到 NUMEROLOGY_SCHEDULE.until 為止）：每三篇排一篇。
    // 排到的那一篇不用每週調研的選題，改從事實表輪替挑一項當骨子。
    let prompt = String(job.prompt);
    let numerologyNotes: string[] = [];
    if (String(job.brand_id) === "nas") {
      const numerologyHistory = await recentNumerologyHistory("nas", String(job.id), job.scheduled_at ? String(job.scheduled_at) : null);
      if (!explicitNumerology(prompt) && shouldUseNumerology({ brandId: "nas", prompt, projectId: job.project_id ? String(job.project_id) : null, scheduledAt: job.scheduled_at ? String(job.scheduled_at) : null, recentFlags: numerologyHistory.flags })) {
        const item = pickFactItem(numerologyHistory.items, String(job.id));
        const structure = pickNumerologyStructure(history.structures || [], String(job.id));
        numerologyNotes = [`本篇改排數字對照，原本的題目沒有用：${prompt.replace(/\s+/g, " ").slice(0, 80)}`];
        prompt = buildNumerologyJobPrompt(item, structure);
        // 題目存回任務，之後「重新優化」才會照數字對照重寫，不會又變回原本的選題
        await updateJob(job.id, { prompt }, "generating");
      }
    }
    const isNumerologyJob = explicitNumerology(prompt) && String(job.brand_id) === "nas";
    // 新配方（數字對照、身體入口、貫徹）本身就是這一輪要比較的變數，不再疊加成效實驗
    const isNewRecipeJob = isNumerologyJob || readRecipeGroup(prompt) === RECIPE_GROUP_NEW;
    try {
      // 數字對照不進成效實驗：實驗一次只改一個變數，換了文體與題目就不是同一組對照
      experiment = isNewRecipeJob ? null : await resolveExperimentArm(String(job.brand_id), String(job.scheduled_at || ""));
      const explicitMovieName = String(prompt.match(/【電影】\s*([^\n]+)/u)?.[1] || "").trim();
      const explicitMovie = findMovieCard(explicitMovieName);
      const requestedD8 = /(?:【本篇流量結構】|【流量結構】)\s*D8/u.test(prompt) || /電影呼應/u.test(prompt);
      let autoMovie = explicitMovie || findMovieCard(String(job.experiment_json?.movie_card_id || ""));
      let movieWarning = "";
      if (requestedD8 && (!explicitMovie || !explicitMovie.brands.includes(String(job.brand_id).toLowerCase() as "nas" | "abl" | "i8"))) {
        const recentMovies = await recentD8MovieIds(String(job.brand_id));
        const recommended = await recommendMovies({ brand: String(job.brand_id), topic: prompt, recentIds: recentMovies, skipRecent: true });
        autoMovie = recommended.recommendations[0]?.movie || null;
        if (!explicitMovieName) {
          // 沒有片名時是正常的自動推薦，不另外報警。
        } else if (!explicitMovie && autoMovie) movieWarning = `資料庫沒有這部電影「${explicitMovieName}」，已改用推薦「${autoMovie.title}」`;
        else if (!explicitMovie && !autoMovie) movieWarning = `資料庫沒有這部電影「${explicitMovieName}」，也找不到適用的替代卡`;
        else if (explicitMovie && !autoMovie) movieWarning = `電影「${explicitMovie.title}」不適用目前品牌，未能找到替代卡`;
        else if (explicitMovie && autoMovie) movieWarning = `電影「${explicitMovie.title}」不適用目前品牌，已改用推薦「${autoMovie.title}」`;
      }
      const generated = await generateFacebookDraft({
        brandId: String(job.brand_id), prompt, seed: String(job.id), history, retry: retryOnce,
        ...(projectGuidelines ? { projectGuidelines } : {}),
        ...(experiment ? { experimentDirective: experiment.directive } : {}),
        ...(autoMovie ? { movieCard: autoMovie } : {}),
        ...(storyMode ? { storyMode } : {}),
        onFirstDraft: (first) => updateJob(job.id, { status: "optimizing", current_step: "自動健檢與 SEO 優化", draft_content: first }, "generating"),
      });
      if (generated.cancelled) return NextResponse.json({ success: true, processed: true, status: "cancelled" });
      draft = generated.draft;
      const postReminders = generated.postReminders;
      const articleReview = generated.articleReview;
      const articleReviewNote = articleReview
        ? `去 AI 味審稿：${articleReview.review_status}${articleReview.review_changes.length ? `，改 ${articleReview.review_changes.length} 處` : ""}`
        : "";
      const minorReviewNote = generated.minorReviewTitles.length
        ? "可再改：" + generated.minorReviewTitles.join("、")
        : "";
      const negatedHits = generated.guardrailHits.filter((hit) => hit.negated);
      if (negatedHits.length) {
        console.info("[auto-pipeline] guardrail negation pass", JSON.stringify(negatedHits.map(({ word, sentence, category }) => ({ word, sentence, category }))));
      }
      const warnings = [rulesVersionNote(), amplifierNote(generated.amplifier), structureNote(generated.structure), ...(movieWarning ? [movieWarning] : []), ...generated.styleNotes, ...numerologyNotes, ...postReminders, ...generated.warnNotes, ...generated.fixes.map((fix) => `自動修正：${fix}`), ...(articleReviewNote ? [articleReviewNote] : []), ...(articleReview?.failure_reason ? [`去 AI 味審稿失敗：${articleReview.failure_reason}`] : [])];
      const blockedReason = generated.blockedReason;
      const reviewFields = articleReview ? {
        original_text: articleReview.original_text,
        review_changes: articleReview.review_changes,
        review_needs_confirm: articleReview.review_needs_confirm,
        review_status: articleReview.review_status,
      } : {};
      const storyForSave = storyMode
        ? {
            ...storedStory!,
            confirm_status: "pending" as const,
            ...(generated.storyBlueprint ? { blueprint: generated.storyBlueprint } : {}),
          }
        : null;
      const mergedExperiment = mergeStoryExperiment({
        ...(job.experiment_json && typeof job.experiment_json === "object" ? job.experiment_json : {}),
        ...(generated.experimentJson && typeof generated.experimentJson === "object" ? generated.experimentJson : {}),
      }, storyForSave);
      let saved = false;
      try {
        saved = await updateJob(job.id, {
        draft_content: draft,
        experiment_json: mergedExperiment,
        warnings,
        ...reviewFields,
        current_step: blockedReason ? "待人工處理" : "生成與優化完成",
        ...(blockedReason ? { status: "manual", error_reason: blockedReason } : {})
        }, "optimizing");
      } catch (error) {
        // migration 尚未套用時，審稿欄位不能讓原本的 FB 流水線整篇失敗；先保存正文，待 migration 後新稿會完整留下紀錄。
        const message = error instanceof Error ? error.message : String(error);
        if (!articleReview || !/column .*does not exist|schema cache/iu.test(message)) throw error;
        console.warn("[auto-pipeline] article review columns unavailable; saving draft without review metadata");
        saved = await updateJob(job.id, {
          draft_content: draft,
          experiment_json: mergedExperiment,
          warnings,
          current_step: blockedReason ? "待人工處理" : "生成與優化完成",
          ...(blockedReason ? { status: "manual", error_reason: blockedReason } : {})
        }, "optimizing");
      }
      if (!saved) {
        return NextResponse.json({ success: true, processed: true, status: "cancelled" });
      }
      if (minorReviewNote && job.test_run !== true) {
        await addNotice(job.batch_id, `${brandName} 任務 ${job.id}\n${draft}\n${minorReviewNote}`);
      }

      if (postReminders.length && !blockedReason && job.test_run !== true) await addNotice(job.batch_id, `${brandName} 任務 ${job.id}：有 ${postReminders.length} 則發文前提醒（不在文章裡），請到自動流水線頁面查看`);
      if (storyMode) {
        await updateJob(job.id, { status: "manual", current_step: blockedReason ? "故事稿完成但需人工修正" : "故事稿完成，待 Erick 確認", error_reason: blockedReason || null, draft_content: draft, experiment_json: mergedExperiment }, "optimizing");
        if (job.test_run !== true) await addNotice(job.batch_id, `${brandName} 故事稿 ${job.id}\n原定時段：${job.scheduled_at || "未指定"}\n手法：${storedStory?.technique || "未記錄"}\n${draft}\n故事稿已完成，請在儀表板確認；通過後才會排程。\n${STORY_ATTENTION_URL}${encodeURIComponent(String(job.id))}`);
      } else if (blockedReason) {
        if (job.test_run !== true) await addNotice(job.batch_id, `${brandName} 任務 ${job.id}：${blockedReason}`);
      } else if (job.draft_only === true) {
        await updateJob(job.id, { status: "manual", current_step: "生成與優化完成，已保存草稿（驗收模式未排程）", error_reason: null, draft_content: draft }, "optimizing");
      } else if (!isSafeToSchedule(job.scheduled_at) || !isQueueEnabled() || job.brand_id === "erick") {
        const reason = !isSafeToSchedule(job.scheduled_at) ? "預定時間已過或距離現在少於 30 分鐘" : !isQueueEnabled() ? "PUBLISH_QUEUE_ENABLED 尚未啟用" : "Erick 個人檔案目前不可排程";
        await updateJob(job.id, { status: "manual", current_step: "生成與優化完成，待人工排程", error_reason: reason, draft_content: draft }, "optimizing");
        if (job.test_run !== true) await addNotice(job.batch_id, `${brandName} 任務 ${job.id}：${reason}`);
      } else {
        const target = getDefaultFacebookPage(job.brand_id);
        if (target.id === "fb_erick") throw new Error("此粉專不可排程");
        const card = await makeCardUrl(job.brand_id, draft);
        const callEnqueue = (withImage: boolean) => fetch(`${env.url}/rest/v1/rpc/enqueue_auto_pipeline_job`, {
          method: "POST", headers: supabaseHeaders(env.key),
          body: JSON.stringify({ p_job_id: job.id, p_content: draft, p_target_page: target.id, ...(withImage ? { p_image_url: card.url } : {}) }),
        });
        const queueId = await retryOnce(async () => {
          let queued = await callEnqueue(Boolean(card.url));
          // 尚未執行新版 SQL（函式沒有 p_image_url）時，退回舊呼叫方式，圖卡不附但文案照常排程
          if (!queued.ok && card.url && [400, 404].includes(queued.status)) { card.url = null; card.error = "資料庫尚未更新支援圖卡"; queued = await callEnqueue(false); }
          if (!queued.ok) throw new Error(`建立社群排程失敗（${queued.status}）：${(await queued.text()).slice(0, 240)}`);
          return await queued.json() as string | null;
        });
        if (!queueId) {
          const latest = await pipelineDb<any[]>("auto_pipeline_jobs", `id=eq.${encodeURIComponent(job.id)}&select=status`);
          if (latest[0]?.status === "cancelled") return NextResponse.json({ success: true, processed: true, status: "cancelled" });
          throw new Error("建立社群排程失敗：資料庫拒絕無效或已取消的任務");
        }
        await updateJob(job.id, { current_step: card.url ? "已排程，未審（附品牌圖卡）" : `已排程，未審（圖卡失敗，改用圖庫：${card.error || "未知原因"}）` });
        // 多平台延伸（預設關閉）：官網文章、IG 輪播、Threads。FB 已排好，這裡任何失敗都只通知，不影響 FB。
        if (isMultiplatformEnabled() && job.test_run !== true) {
          try {
            const multi = await runMultiplatform({
              env, jobId: job.id, brandShort: job.brand_id, brandName, master: draft,
              fbScheduledAt: job.scheduled_at, fbQueueId: String(queueId), coverUrl: card.url,
              funnel: readFunnelFromPrompt(String(job.prompt || "")),
              ...(experiment ? { experiment: { experiment_id: experiment.experimentId, variable: experiment.variable, arm: experiment.arm } } : {}),
            });
            const summary = summarize(multi);
            await updateJob(job.id, { current_step: summary.step });
            if (summary.problems.length) await addNotice(job.batch_id, `${brandName} 任務 ${job.id}：${summary.problems.join("；")}`);
            try { await updateJob(job.id, { social_results: multi }); } catch { /* 資料表尚未新增 social_results 欄位時略過 */ }
          } catch (multiError) {
            const reason = multiError instanceof Error ? multiError.message : String(multiError);
            console.error("Auto pipeline multiplatform step failed:", reason);
            await addNotice(job.batch_id, `${brandName} 任務 ${job.id}：FB 已排程，但官網、IG、Threads 排程失敗：${reason.slice(0, 200)}`);
          }
        }
      }
      await pipelineDb("auto_pipeline_batches", `id=eq.${encodeURIComponent(job.batch_id)}`, { method: "PATCH", body: JSON.stringify({ status: "running", updated_at: new Date().toISOString() }) });
      try { await sendBatchNotice(job.batch_id); } catch (notificationError) { console.error("Auto pipeline batch finalization/notification failed:", notificationError); }
      return NextResponse.json({ success: true, processed: true, jobId: job.id, status: blockedReason ? "manual" : "complete" });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const markedFailed = await updateJob(job.id, { status: "failed", current_step: "失敗並停止", retry_count: 1, error_reason: reason, ...(draft ? { draft_content: draft } : {}) }, "generating")
        || await updateJob(job.id, { status: "failed", current_step: "失敗並停止", retry_count: 1, error_reason: reason, ...(draft ? { draft_content: draft } : {}) }, "optimizing");
      if (!markedFailed) return NextResponse.json({ success: true, processed: true, status: "cancelled" });
      if (job.test_run !== true) await addNotice(job.batch_id, `${brandName} 任務 ${job.id} 失敗：${reason}`);
      try { await sendBatchNotice(job.batch_id); } catch (notificationError) { console.error("Auto pipeline batch finalization/notification failed:", notificationError); }
      return NextResponse.json({ success: false, processed: true, jobId: job.id, error: reason }, { status: 200 });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "流水線執行失敗" }, { status: 500 });
  }
}
