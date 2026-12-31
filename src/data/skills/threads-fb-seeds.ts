import { FLOW_STRUCTURES } from "@/data/skills/flow-structures";
import { ERICK_OPENERS } from "@/data/skills/erick-corrections";
import {
  THREADS_EXAMPLE_QUESTIONS,
  THREADS_STANCE_RULE,
  THREADS_STRUCTURE_IDS,
  sanitizeTopicSummary,
  threadsBrandContext,
  type ThreadsBrand,
  type ThreadsStructureId,
} from "@/data/skills/threads-method";

/** FB 長文沿用 0e4e0f1 的五步；Threads v2.5 的短文五步不可共用。 */
export const FACEBOOK_REPLY_STEPS = [
  `鉤子：第一句單獨成段，25 個字以內（建議 10 到 20 字）。固定用 challenge（挑戰讀者）、you（你開場）、freeinfo（開頭就給東西）其中一型；不交代背景，不以「${ERICK_OPENERS.join("／")}」開頭。`,
  "場面加表態：第二段才概括熱門場面的意思，不貼原文、不點名，並用一句話說清楚立場。",
  "拆一刀：用意識結構切出別人沒講到的一層角度，但正文不寫框架名稱；每段結尾留下讓人想讀下一段的理由。",
  "給好處：給讀者今天就能照做的動作或判斷方法，至少有明確動詞和具體做法；讓人覺得做得到、很快、不費力，不能只丟問題。",
  "留口：用一句讓人想回應或選邊的話收尾，可省略。",
] as const;

export const THREADS_FB_SEED_METHOD_VERSION = "threads-fb-seed-v1";
export const SEED_AGE_MIN_MS = 72 * 60 * 60 * 1000;
export const SEED_AGE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
// Daily snapshots are expected; allow up to two days of sync delay while retaining a near-72h read.
export const SEED_72H_SNAPSHOT_TOLERANCE_MS = 48 * 60 * 60 * 1000;
export const SEED_WEEKLY_LIMIT = 3;

export interface SeedMetricSnapshot {
  queue_id: string | null;
  platform: string;
  brand: string;
  post_id: string;
  published_at: string;
  source_synced_at: string;
  views: number | null;
  reader_replies: number | null;
}

export interface ThreadSeedMetric {
  queueId: string;
  postId: string;
  brand: ThreadsBrand;
  publishedAt: string;
  observedAt: string;
  views: number | null;
  readerReplies: number | null;
  brand30dMedianViews: number | null;
  qualifiesByViews: boolean;
  qualifiesByReaderReplies: boolean;
}

const eligibleBrand = (value: string): value is ThreadsBrand => value === "abl" || value === "nas" || value === "i8";
const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Select the first available daily snapshot at/after 72 hours, allowing at most 48 hours of sync drift. */
function snapshotAt72Hours(rows: SeedMetricSnapshot[]): SeedMetricSnapshot | null {
  const valid = rows.filter((row) => {
    const age = Date.parse(row.source_synced_at) - Date.parse(row.published_at);
    return Number.isFinite(age) && age >= SEED_AGE_MIN_MS && age <= SEED_AGE_MIN_MS + SEED_72H_SNAPSHOT_TOLERANCE_MS;
  });
  valid.sort((a, b) => Date.parse(a.source_synced_at) - Date.parse(b.source_synced_at));
  return valid[0] || null;
}

/** Compare every post with a per-post 72h snapshot; missing views/replies stay unknown, never zero. */
export function evaluateThreadSeedMetrics(snapshots: SeedMetricSnapshot[], now = new Date()): ThreadSeedMetric[] {
  const groups = new Map<string, SeedMetricSnapshot[]>();
  for (const row of snapshots) {
    if (row.platform !== "threads" || !row.queue_id || !eligibleBrand(row.brand)) continue;
    const group = groups.get(row.queue_id) || [];
    group.push(row);
    groups.set(row.queue_id, group);
  }

  const posts = Array.from(groups.entries()).flatMap(([queueId, rows]) => {
    const snapshot = snapshotAt72Hours(rows);
    if (!snapshot) return [];
    const publishedMs = Date.parse(snapshot.published_at);
    return [{
      queueId,
      postId: snapshot.post_id,
      brand: snapshot.brand as ThreadsBrand,
      publishedAt: snapshot.published_at,
      observedAt: snapshot.source_synced_at,
      publishedMs,
      views: Number.isFinite(snapshot.views) ? snapshot.views : null,
      readerReplies: Number.isFinite(snapshot.reader_replies) ? snapshot.reader_replies : null,
    }];
  });

  const recentCutoff = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const medians = new Map<ThreadsBrand, number | null>();
  for (const brand of ["abl", "nas", "i8"] as const) {
    const recentViews = posts
      .filter((post) => post.brand === brand && post.publishedMs >= recentCutoff && post.publishedMs <= now.getTime())
      .map((post) => post.views)
      .filter((value): value is number => value !== null);
    medians.set(brand, median(recentViews));
  }

  return posts.flatMap((post) => {
    const age = now.getTime() - post.publishedMs;
    if (age < SEED_AGE_MIN_MS || age > SEED_AGE_MAX_MS) return [];
    const baseline = medians.get(post.brand) ?? null;
    return [{
      queueId: post.queueId,
      postId: post.postId,
      brand: post.brand,
      publishedAt: post.publishedAt,
      observedAt: post.observedAt,
      views: post.views,
      readerReplies: post.readerReplies,
      brand30dMedianViews: baseline,
      qualifiesByViews: post.views !== null && baseline !== null && post.views > baseline * 2,
      qualifiesByReaderReplies: post.readerReplies !== null && post.readerReplies >= 3,
    }];
  });
}

export interface SeedFacebookPromptInput {
  brand: ThreadsBrand;
  structureType: ThreadsStructureId;
  threadText: string;
  sourcePostId: string;
  readerReplies: number | null;
}

/** The full FB prompt is anchored to the sole Threads method and flow-structures sources. */
export function buildSeedFacebookPrompt(input: SeedFacebookPromptInput): string {
  if (!(THREADS_STRUCTURE_IDS as readonly string[]).includes(input.structureType)) {
    throw new Error(`Threads 種子不可使用結構型 ${input.structureType}`);
  }
  const structure = FLOW_STRUCTURES[input.structureType];
  const safeThread = sanitizeTopicSummary(input.threadText);
  if (!structure || !safeThread) throw new Error("Threads 種子缺少結構型或原文摘要");
  return [
    `【本篇流量結構】${input.structureType}`,
    "【任務】把一篇表現良好的 Threads 短文擴寫成 Facebook 長文。只延伸核心觀點與場面，不逐句改寫或複製原文；不捏造艾瑞克、客戶或讀者的真實經歷。",
    `【種子來源】Threads post_id：${input.sourcePostId}；讀者留言數：${input.readerReplies === null ? "未知" : input.readerReplies}`,
    `【Threads 內容摘要】${safeThread}`,
    `【品牌與受眾】\n${threadsBrandContext(input.brand)}`,
    "【接話五步】",
    ...FACEBOOK_REPLY_STEPS.map((step, index) => `${index + 1}. ${step}`),
    `【本篇 FB 長文骨幹】完整採用 flow-structures.ts 的 ${structure.id}「${structure.name}」，所有檢查點都要出現在正文；字數依該型建議 ${structure.length[0]} 到 ${structure.length[1]} 字。`,
    "【例子三問】",
    ...THREADS_EXAMPLE_QUESTIONS.map((question, index) => `${index + 1}. ${question}`),
    "寫完後在內部逐題自檢；任一題答否或不確定，就修正例子後再輸出。不要把自檢答案放進文章。",
    THREADS_STANCE_RULE,
    "【留言素材】可以使用讀者留言的意思作為觀察，但不寫帳號、不逐字引用。若沒有留言原文，只知道留言數，禁止推測留言內容。",
    "【引用】沿用既有知識庫查證與引用規則；不得憑記憶添加書名或觀點。",
    "Facebook 文案需完整、易讀，保留自然段落。輸出文章本文，不附上這份規格或內部自檢。",
  ].join("\n");
}
