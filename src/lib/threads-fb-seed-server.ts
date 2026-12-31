import "server-only";
import { AUTOMATIC_THREADS_BRANDS, isAutomaticThreadsBrand } from "@/lib/automatic-threads-brands";
import { FLOW_STRUCTURES, type FlowCheckResult } from "@/data/skills/flow-structures";
import { THREADS_STRUCTURE_IDS, type ThreadsBrand, type ThreadsStructureId } from "@/data/skills/threads-method";
import { buildSeedFacebookPrompt, evaluateThreadSeedMetrics, SEED_WEEKLY_LIMIT, type SeedMetricSnapshot } from "@/data/skills/threads-fb-seeds";
import { callFlowStructureCheck } from "@/lib/ai-provider";
import { generateFacebookDraft, recentStyleHistory } from "@/lib/auto-generate";
import { ingestSnapshots } from "@/lib/experiment-server";
import { getDefaultFacebookPage } from "@/lib/facebook-pages";
import { pipelineDb } from "@/lib/auto-pipeline-server";

const DAY_MS = 24 * 60 * 60 * 1000;
type DirectRun = {
  queue_id: string;
  brand: ThreadsBrand;
  structure_type: string | null;
  original_content: string | null;
  final_content: string | null;
  generation_status: string;
};
type QueueRow = { id: string; brand: ThreadsBrand; content: string; result: { postId?: string } | null; sent_at: string };
type SeedRow = {
  id: string; brand: ThreadsBrand; source_threads_queue_id: string; status: string;
  draft_content: string | null; created_at: string; scheduled_at: string | null;
};

function idList(ids: string[]): string {
  return `(${ids.map((id) => encodeURIComponent(id)).join(",")})`;
}

function taipeiWeek(now: Date): { start: string; end: string } {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const day = local.getUTCDay() || 7;
  const monday = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - day + 1) - 8 * 60 * 60 * 1000);
  const nextMonday = new Date(monday.getTime() + 7 * DAY_MS);
  return { start: monday.toISOString(), end: nextMonday.toISOString() };
}

function nextTaipeiDate(now: Date, daysAhead = 1): string {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const next = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysAhead));
  return next.toISOString().slice(0, 10);
}

function fbSeedScheduleAt(date: string, brand: ThreadsBrand): string {
  const time = brand === "abl" ? "10:10" : "20:10";
  return new Date(`${date}T${time}:00+08:00`).toISOString();
}

async function retryOnce<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch {
    return await run();
  }
}

function structureCheckWarnings(check: FlowCheckResult): string[] {
  return check.checkpoints.filter((item) => item.hit !== "yes").map((item) => `${item.id} ${item.hit}：${item.note || item.evidence || "未完整命中"}`);
}

async function loadSeedInputs(now: Date) {
  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const queue = await pipelineDb<QueueRow[]>(
    "social_publish_queue",
    `platform=eq.threads&status=eq.sent&sent_at=gte.${encodeURIComponent(since)}&order=sent_at.desc&limit=1000&select=id,brand,content,result,sent_at`,
  );
  const queueIds = queue.map((row) => row.id);
  if (!queueIds.length) return { queue, runs: [] as DirectRun[], metrics: [] };
  const [runs, snapshots] = await Promise.all([
    pipelineDb<DirectRun[]>("threads_direct_daily_runs", `queue_id=in.${idList(queueIds)}&generation_status=eq.generated&select=queue_id,brand,structure_type,original_content,final_content,generation_status&limit=1000`),
    pipelineDb<SeedMetricSnapshot[]>("post_snapshots", `queue_id=in.${idList(queueIds)}&platform=eq.threads&order=source_synced_at.asc&select=queue_id,platform,brand,post_id,published_at,source_synced_at,views,reader_replies&limit=5000`),
  ]);
  return { queue, runs, metrics: evaluateThreadSeedMetrics(snapshots, now) };
}

async function countCreatedThisWeek(brand: ThreadsBrand, now: Date): Promise<number> {
  const { start, end } = taipeiWeek(now);
  const rows = await pipelineDb<SeedRow[]>("threads_fb_seed_drafts", `brand=eq.${brand}&created_at=gte.${encodeURIComponent(start)}&created_at=lt.${encodeURIComponent(end)}&is_test=eq.false&status=in.(draft,scheduled,sent)&select=id&limit=50`);
  return rows.length;
}

async function generateAndSaveSeed(input: {
  source: QueueRow;
  run: DirectRun;
  metric: ReturnType<typeof evaluateThreadSeedMetrics>[number];
}): Promise<{ seedId: string | null; status: string; warningCount: number }> {
  const structureType = input.run.structure_type as ThreadsStructureId;
  const sourceText = input.run.final_content || input.run.original_content || input.source.content;
  const prompt = buildSeedFacebookPrompt({
    brand: input.metric.brand,
    structureType,
    threadText: sourceText,
    sourcePostId: input.metric.postId,
    readerReplies: input.metric.readerReplies,
  });
  const structure = FLOW_STRUCTURES[structureType];
  if (!structure || !structure.brands.includes(input.metric.brand)) throw new Error(`結構型 ${structureType} 不適用 ${input.metric.brand}`);

  let history = await recentStyleHistory(input.metric.brand, `seed:${input.source.id}`);
  let generated = await generateFacebookDraft({ brandId: input.metric.brand, prompt, seed: `threads-seed:${input.source.id}`, history, retry: retryOnce });
  let check = await callFlowStructureCheck(generated.draft, structureType);
  let warnings = structureCheckWarnings(check);
  if (warnings.length) {
    const missing = structure.checkpoints.filter((item) => check.checkpoints.find((hit) => hit.id === item.id)?.hit !== "yes");
    const rewritePrompt = `${prompt}\n\n【結構補正】上一版尚未完整做到以下檢查點，請只依原文主張與允許素材補齊後重寫；每一點都要明確出現在正文：\n${missing.map((item) => `- ${item.id} ${item.label}：${item.look}`).join("\n")}`;
    history = await recentStyleHistory(input.metric.brand, `seed:${input.source.id}:retry`);
    generated = await generateFacebookDraft({ brandId: input.metric.brand, prompt: rewritePrompt, seed: `threads-seed:${input.source.id}:retry`, history, retry: retryOnce });
    check = await callFlowStructureCheck(generated.draft, structureType);
    warnings = structureCheckWarnings(check);
  }
  if (warnings.length) throw new Error(`完整結構檢查仍未全數通過：${warnings.join("、")}`);
  if (generated.blockedReason) throw new Error(`FB 品質檢查阻擋：${generated.blockedReason}`);

  const row = {
    source_threads_queue_id: input.source.id,
    source_threads_post_id: input.metric.postId,
    brand: input.metric.brand,
    structure_type: structureType,
    source_published_at: input.metric.publishedAt,
    source_synced_at: input.metric.observedAt,
    source_72h_views: input.metric.views,
    brand_30d_median_views: input.metric.brand30dMedianViews,
    source_reader_replies: input.metric.readerReplies,
    qualifies_by_views: input.metric.qualifiesByViews,
    qualifies_by_reader_replies: input.metric.qualifiesByReaderReplies,
    draft_content: generated.draft,
    structure_check: check,
    warnings: [...warnings, ...(generated.blockedReason ? [generated.blockedReason] : []), ...generated.warnNotes],
    status: "draft",
    is_test: false,
  };
  const saved = await pipelineDb<Array<{ id: string }>>("threads_fb_seed_drafts", "on_conflict=source_threads_queue_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(row),
  });
  return { seedId: saved[0]?.id || null, status: saved.length ? "draft" : "already_exists", warningCount: warnings.length };
}

async function scheduleWaitingDrafts(now: Date): Promise<Array<{ brand: string; seedId: string; queueId: string; scheduledAt: string }>> {
  const scheduled: Array<{ brand: string; seedId: string; queueId: string; scheduledAt: string }> = [];
  for (const brand of AUTOMATIC_THREADS_BRANDS) {
    // A brand's old queue drains independently; the SQL RPC repeats this check transactionally.
    const oldPending = await pipelineDb<Array<{ id: string }>>(
      "publish_queue",
      `brand_id=eq.${brand}&status=eq.pending&is_test=eq.false&source=neq.threads_seed&select=id&limit=1`,
    );
    if (oldPending.length) continue;
    const { start, end } = taipeiWeek(now);
    const used = await pipelineDb<SeedRow[]>("threads_fb_seed_drafts", `brand=eq.${brand}&status=in.(scheduled,sent)&scheduled_at=gte.${encodeURIComponent(start)}&scheduled_at=lt.${encodeURIComponent(end)}&is_test=eq.false&select=id,scheduled_at&limit=3`);
    const slots = Math.max(0, SEED_WEEKLY_LIMIT - used.length);
    if (!slots) continue;
    const drafts = await pipelineDb<SeedRow[]>("threads_fb_seed_drafts", `brand=eq.${brand}&status=eq.draft&is_test=eq.false&order=created_at.asc&limit=${slots}&select=id,brand,source_threads_queue_id,status,draft_content,created_at,scheduled_at`);
    for (let index = 0; index < drafts.length; index++) {
      const draft = drafts[index];
      if (!draft.draft_content) continue;
      const date = nextTaipeiDate(now, 1 + index * 2);
      const scheduledAt = fbSeedScheduleAt(date, brand);
      const target = getDefaultFacebookPage(brand);
      const scheduledResult = await pipelineDb<string | null | Array<{ schedule_threads_fb_seed: string | null }>>("rpc/schedule_threads_fb_seed", "", {
        method: "POST", body: JSON.stringify({ p_seed_id: draft.id, p_target_page: target.id, p_scheduled_at: scheduledAt }),
      });
      const queueId = typeof scheduledResult === "string" ? scheduledResult : scheduledResult?.[0]?.schedule_threads_fb_seed || null;
      if (queueId) scheduled.push({ brand, seedId: draft.id, queueId, scheduledAt });
    }
  }
  return scheduled;
}

export interface DailyThreadsSeedResult {
  scanned: number;
  eligible: number;
  snapshotInserted: number;
  snapshotSyncError: string | null;
  generated: Array<{ brand: string; postId: string; seedId: string | null; status: string; warningCount: number }>;
  scheduled: Array<{ brand: string; seedId: string; queueId: string; scheduledAt: string }>;
  oldFbPending: boolean;
}

export async function runDailyThreadsSeedProcess(
  now = new Date(),
  options: { snapshotsAlreadySynced?: boolean } = {},
): Promise<DailyThreadsSeedResult> {
  let snapshotInserted = 0;
  let snapshotSyncError: string | null = null;
  if (!options.snapshotsAlreadySynced) {
    try {
      snapshotInserted = (await ingestSnapshots(now)).inserted;
    } catch (error) {
      snapshotSyncError = (error instanceof Error ? error.message : String(error)).replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]").slice(0, 220);
    }
  }
  const loaded = await loadSeedInputs(now);
  const queueById = new Map(loaded.queue.map((row) => [row.id, row]));
  const runByQueueId = new Map(loaded.runs.map((row) => [row.queue_id, row]));
  const metrics = [...loaded.metrics]
    .filter((metric) => isAutomaticThreadsBrand(metric.brand))
    .filter((metric) => metric.qualifiesByViews || metric.qualifiesByReaderReplies)
    .filter((metric) => {
      const run = runByQueueId.get(metric.queueId);
      const source = queueById.get(metric.queueId);
      return !!run && !!source && run.generation_status === "generated"
        && THREADS_STRUCTURE_IDS.includes(run.structure_type as ThreadsStructureId)
        && run.brand === metric.brand && source.brand === metric.brand;
    })
    .sort((a, b) => {
      const score = (m: typeof a) => (m.qualifiesByReaderReplies ? 1 : 0) + (m.qualifiesByViews && m.brand30dMedianViews ? m.views! / Math.max(1, m.brand30dMedianViews) / 2 : 0);
      return score(b) - score(a);
    });

  const already = metrics.length
    ? await pipelineDb<Array<{ source_threads_queue_id: string }>>("threads_fb_seed_drafts", `source_threads_queue_id=in.${idList(metrics.map((item) => item.queueId))}&is_test=eq.false&select=source_threads_queue_id&limit=1000`).catch(() => [])
    : [];
  const existingIds = new Set(already.map((row) => row.source_threads_queue_id));
  const generated: DailyThreadsSeedResult["generated"] = [];
  const weeklyCounts = new Map<ThreadsBrand, number>();
  const generatedToday = new Set<ThreadsBrand>();
  for (const brand of AUTOMATIC_THREADS_BRANDS) weeklyCounts.set(brand, await countCreatedThisWeek(brand, now));
  const pendingCandidates = metrics.filter((metric) => !existingIds.has(metric.queueId));

  for (const metric of pendingCandidates) {
    if (generatedToday.has(metric.brand)) continue;
    if ((weeklyCounts.get(metric.brand) || 0) >= SEED_WEEKLY_LIMIT) continue;
    const source = queueById.get(metric.queueId);
    const run = runByQueueId.get(metric.queueId);
    if (!source || !run) continue;
    try {
      const outcome = await generateAndSaveSeed({ source, run, metric });
      generated.push({ brand: metric.brand, postId: metric.postId, ...outcome });
      if (outcome.seedId) {
        generatedToday.add(metric.brand);
        weeklyCounts.set(metric.brand, (weeklyCounts.get(metric.brand) || 0) + 1);
      }
    } catch (error) {
      const reason = (error instanceof Error ? error.message : String(error)).replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]").slice(0, 220);
      generated.push({ brand: metric.brand, postId: metric.postId, seedId: null, status: `failed:${reason}`, warningCount: 1 });
      // A failed generation is not counted toward the weekly posting quota; retry on the next daily run.
    }
  }

  const scheduled = await scheduleWaitingDrafts(now);
  const oldPending = await pipelineDb<Array<{ id: string; brand_id: string }>>("publish_queue", "status=eq.pending&is_test=eq.false&source=neq.threads_seed&select=id,brand_id&limit=1000");
  return { scanned: loaded.metrics.length, eligible: metrics.length, snapshotInserted, snapshotSyncError, generated, scheduled, oldFbPending: oldPending.length > 0 };
}

/** Dry-run validation input: generates and checks a fake source without touching either queue. */
export async function generateSeedFixtureDraft(input: {
  brand: ThreadsBrand;
  structureType: ThreadsStructureId;
  sourcePostId: string;
  text: string;
  readerReplies?: number | null;
}): Promise<{ draft: string; structureCheck: FlowCheckResult; warnings: string[] }> {
  const prompt = buildSeedFacebookPrompt({
    brand: input.brand,
    structureType: input.structureType,
    threadText: input.text,
    sourcePostId: input.sourcePostId,
    readerReplies: input.readerReplies ?? null,
  });
  let history = await recentStyleHistory(input.brand, `fixture:${input.sourcePostId}`);
  let generated = await generateFacebookDraft({
    brandId: input.brand,
    prompt,
    seed: `threads-seed-fixture:${input.brand}:${input.structureType}`,
    history,
    retry: retryOnce,
  });
  let structureCheck = await callFlowStructureCheck(generated.draft, input.structureType);
  let warnings = structureCheckWarnings(structureCheck);
  if (warnings.length) {
    const structure = FLOW_STRUCTURES[input.structureType];
    const missing = structure.checkpoints.filter((item) => structureCheck.checkpoints.find((hit) => hit.id === item.id)?.hit !== "yes");
    const rewritePrompt = `${prompt}\n\n【結構補正】上一版尚未完整做到以下檢查點，請只依原文主張與允許素材補齊後重寫；每一點都要明確出現在正文：\n${missing.map((item) => `- ${item.id} ${item.label}：${item.look}`).join("\n")}`;
    history = await recentStyleHistory(input.brand, `fixture:${input.sourcePostId}:retry`);
    generated = await generateFacebookDraft({
      brandId: input.brand,
      prompt: rewritePrompt,
      seed: `threads-seed-fixture:${input.brand}:${input.structureType}:retry`,
      history,
      retry: retryOnce,
    });
    structureCheck = await callFlowStructureCheck(generated.draft, input.structureType);
    warnings = structureCheckWarnings(structureCheck);
  }
  return { draft: generated.draft, structureCheck, warnings };
}
