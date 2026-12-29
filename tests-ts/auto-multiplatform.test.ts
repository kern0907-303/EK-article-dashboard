import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { derivedPlatformResult, deriveVersions, isInstagramEnabled, isMultiplatformEnabled, linkArticleToFacebookQueue, platformsWithRedlineViolations, platformTimes, shouldAdoptInstagramRetrySlides, shouldAdoptRetrySlides, shouldKeepOriginalTextWithRetrySlides, slideRedlineViolations, summarize, THREADS_MAX, trimAtBoundary } from "../src/lib/auto-multiplatform";

async function main() {

  assert.equal(shouldAdoptRetrySlides(true, false, 2), true, "Threads 通過且 IG 尚未接受時採用新輪播");
  assert.equal(shouldAdoptRetrySlides(true, true, 2), false, "IG 已通過時 Threads 重試不可覆寫它的輪播");
  assert.equal(shouldAdoptRetrySlides(true, false, 1), false, "少於兩張的 Threads 重試輪播不可採用");
  assert.equal(shouldAdoptRetrySlides(true, true, 3, true, false), true, "原輪播有紅線時以安全重試輪播替換，即使 IG 文字已通過");
  assert.equal(shouldAdoptRetrySlides(true, false, 3, false, true), false, "重試輪播有紅線時不可採用");
  assert.deepEqual(platformsWithRedlineViolations("ai", ["禁詞"], []), ["threads"], "只有 Threads 命中紅線時只重寫 Threads");
  assert.deepEqual(platformsWithRedlineViolations("ai", [], ["禁詞"]), ["instagram"], "只有 IG 命中紅線時只重寫 IG");
  assert.deepEqual(platformsWithRedlineViolations("ai", ["禁詞"], ["另一禁詞"]), ["threads", "instagram"]);
  assert.deepEqual(platformsWithRedlineViolations("ai", [], [], ["禁詞"], { threads: false, instagram: true }), ["instagram"], "只有輪播圖卡命中時重寫 IG 圖卡版本");
  assert.deepEqual(platformsWithRedlineViolations("ai", [], [], ["禁詞"], { threads: true, instagram: true }), ["instagram"], "Threads 與 IG 都要做時，圖卡紅線只重寫 IG 一次即可取得共用輪播");
  assert.deepEqual(platformsWithRedlineViolations("ai", [], [], ["禁詞"], { threads: true, instagram: false }), ["threads"], "只補 Threads 時圖卡命中要重寫 Threads 的圖卡來源");
  assert.deepEqual(platformsWithRedlineViolations("ai", [], [], [], { threads: true, instagram: true }, { threads: true, instagram: false }), [], "只有改寫失敗、沒有紅線時不可增加一輪重複模型呼叫");
  assert.deepEqual(platformsWithRedlineViolations("ai", [], ["禁詞"], [], { threads: true, instagram: true }, { threads: true, instagram: false }), ["threads", "instagram"], "另一平台命中紅線時，原本失敗的平台仍保留重試機會");
  assert.deepEqual(platformsWithRedlineViolations("fallback", ["禁詞"], ["禁詞"]), [], "機械備援不可觸發紅線重寫模型呼叫");
  assert.equal(shouldAdoptInstagramRetrySlides(true, 3), false, "IG 重寫不得覆蓋已通過 Threads 的圖卡");
  assert.equal(shouldAdoptInstagramRetrySlides(false, 2), true, "Threads 未通過時可採用 IG 重試圖卡");
  assert.equal(shouldAdoptInstagramRetrySlides(false, 1), false, "IG 重試圖卡不足兩張時不採用");
  assert.equal(shouldAdoptInstagramRetrySlides(true, 3, true, false), true, "原輪播有紅線時以安全 IG 重試輪播替換");
  assert.equal(shouldAdoptInstagramRetrySlides(false, 3, false, true), false, "不能採用含品牌紅線的 IG 重試輪播");
  assert.equal(shouldKeepOriginalTextWithRetrySlides(true, false, 2, true), true, "只有圖卡踩紅線時保留合格的原說明文字並採安全重試圖卡");
  assert.equal(shouldKeepOriginalTextWithRetrySlides(false, false, 2, true), false, "原說明文字踩紅線時不可用它搭配重試圖卡");
  assert.deepEqual(slideRedlineViolations(["一般管理觀點"], "brand_b_nas"), []);
  assert.ok(slideRedlineViolations(["這能根治失眠"], "brand_b_nas").includes("根治"), "圖卡文字必須沿用發布品牌紅線檢查");

  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;

  // 開關預設關閉
  delete process.env.AUTO_MULTIPLATFORM_ENABLED;
  assert.equal(isMultiplatformEnabled(), false);
  process.env.AUTO_MULTIPLATFORM_ENABLED = "true";
  assert.equal(isMultiplatformEnabled(), true);

  delete process.env.AUTO_IG_ENABLED;
  assert.equal(isInstagramEnabled(), true, "未設定 IG 開關時維持既有行為");
  process.env.AUTO_IG_ENABLED = "false";
  assert.equal(isInstagramEnabled(), false);
  process.env.AUTO_IG_ENABLED = "true";
  assert.equal(isInstagramEnabled(), true);

  // 時間錯開：預設 IG +2 小時、Threads +10 小時
  const fb = "2026-10-20T02:10:00.000Z";
  delete process.env.AUTO_IG_OFFSET_MIN;
  delete process.env.AUTO_THREADS_OFFSET_MIN;
  const t = platformTimes(fb);
  assert.equal(t.instagram, "2026-10-20T04:10:00.000Z");
  assert.equal(t.threads, "2026-10-20T12:10:00.000Z");
  process.env.AUTO_IG_OFFSET_MIN = "30";
  assert.equal(platformTimes(fb).instagram, "2026-10-20T02:40:00.000Z");
  process.env.AUTO_IG_OFFSET_MIN = "abc";
  assert.equal(platformTimes(fb).instagram, "2026-10-20T04:10:00.000Z");

  // 截斷在句尾，不砍在句中
  const long = "這是第一句。".repeat(100);
  const cut = trimAtBoundary(long, 50);
  assert.ok(cut.length <= 50 && cut.endsWith("。"));
  assert.equal(trimAtBoundary("短文", 50), "短文");

  // 沒有文字模型密鑰時，Threads 留空避免硬截必留句；IG 保留既有機械式版本
  const master = Array.from({ length: 30 }, (_, i) => `第${i + 1}段，講一個重點，讓人讀完有感覺。這是補充說明。`).join("\n\n");
  const derived = await deriveVersions(master);
  assert.equal(derived.source, "fallback");
  assert.equal(derived.threads, "");
  assert.ok(derived.instagram.length > 0 && derived.instagram.length <= 2200);
  assert.ok(derived.slides.length >= 2 && derived.slides.length <= 7);
  assert.ok(!/[—─]/.test(derived.threads + derived.instagram));
  assert.ok(derived.note.includes("停止排程"));
  assert.ok(derived.note.includes("機械式"));

  process.env.AUTO_IG_ENABLED = "false";
  const noIg = await deriveVersions(master, [], ["threads"]);
  assert.equal(noIg.instagram, "", "只要求 Threads 時不產生 IG 說明稿");
  assert.deepEqual(noIg.slides, [], "IG 關閉時只要求 Threads 不產生 IG 輪播圖卡");
  process.env.AUTO_IG_ENABLED = "true";

  const impossibleThreads = await deriveVersions(
    `開場原句${"中".repeat(THREADS_MAX + 10)}。\n\n這幾天留意一下。\n\n收尾原句。`,
    [],
    ["threads"],
  );
  assert.equal(impossibleThreads.threads, "");
  assert.equal(impossibleThreads.source, "fallback");
  assert.ok(impossibleThreads.threadsError?.includes("未呼叫模型"), "必留內容已超過上限時應在模型呼叫前停止");

  const threadsOnlyFailure = {
    threads: "", instagram: "已通過檢查的 IG 版本", slides: ["封面", "內容"],
    source: "ai" as const, note: "Threads 未排程", threadsError: "必留句缺失",
  };
  assert.equal(derivedPlatformResult(threadsOnlyFailure, "threads").error, "必留句缺失");
  assert.equal(derivedPlatformResult(threadsOnlyFailure, "instagram").content, "已通過檢查的 IG 版本", "Threads 失敗不影響 IG 的有效改寫");
  const instagramOnlyFailure = {
    threads: "已通過檢查的 Threads 版本", instagram: "", slides: [],
    source: "ai" as const, note: "IG 未排程", instagramError: "段落覆蓋不足",
  };
  assert.equal(derivedPlatformResult(instagramOnlyFailure, "threads").content, "已通過檢查的 Threads 版本", "IG 失敗不影響 Threads 的有效改寫");
  assert.equal(derivedPlatformResult(instagramOnlyFailure, "instagram").error, "段落覆蓋不足");

  // 摘要：全部成功與部分失敗
  const ok = { ok: true } as const;
  assert.equal(summarize({ derived: { source: "ai", note: "" }, instagram: ok, threads: ok, website: ok }).problems.length, 0);
  const partial = summarize({ derived: { source: "ai", note: "" }, instagram: { ok: false, error: "圖卡失敗" }, threads: ok, website: ok });
  assert.ok(partial.step.includes("IG失敗") && partial.problems.some((p) => p.includes("圖卡失敗")));
  const skipped = summarize({ derived: { source: "ai", note: "" }, instagram: { ok: false, skipped: true }, threads: ok, website: ok });
  assert.ok(skipped.step.includes("IG已依設定略過"));
  assert.equal(skipped.problems.length, 0);
  const noDuplicate = summarize({ derived: { source: "ai", note: "Threads 未排程：必留句缺失" }, instagram: ok, threads: { ok: false, error: "必留句缺失" }, website: ok });
  assert.equal(noDuplicate.problems.filter((p) => p.includes("必留句缺失")).length, 1, "衍生摘要與平台錯誤不可重複顯示同一原因");
  const wrappedFailure = summarize({
    derived: { source: "fallback", note: "Threads 未排程：必留句缺失" },
    instagram: ok,
    threads: { ok: false, error: "改寫沒有成功，不更新排程：Threads 未排程：必留句缺失" },
    website: ok,
  });
  assert.equal(wrappedFailure.problems.filter((p) => p.includes("必留句缺失")).length, 1, "整個改寫失敗時摘要不得重複列平台錯誤與衍生原因");
  const shortSharedError = summarize({
    derived: { source: "fallback", note: "Threads 未排程：x；IG 未排程：另一項含 x 的原因" },
    instagram: { ok: false, error: "IG 另外失敗" },
    threads: { ok: false, error: "x" },
    website: ok,
  });
  assert.ok(shortSharedError.problems.some((problem) => problem.includes("IG 未排程：另一項含 x 的原因")), "去重短錯誤不得誤刪另一平台的獨立原因");
  const failedNote = "Threads 與 IG 改寫未通過，停止排程；必留句超過 480 字";
  const fallbackSummary = summarize({
    derived: { source: "fallback", note: failedNote },
    instagram: { ok: false, error: `改寫沒有成功，不排程：${failedNote}` },
    threads: { ok: false, error: `改寫沒有成功，不排程：${failedNote}` },
    website: ok,
  });
  assert.ok(!fallbackSummary.problems.includes(failedNote), "fallback note 已包含在平台錯誤中時不可再獨立重複列出");
  const semicolonError = "Threads 超過 480 字；必留原句完整，但中段仍需縮短";
  const semicolonDuplicate = summarize({ derived: { source: "ai", note: `Threads 未排程：${semicolonError}` }, instagram: ok, threads: { ok: false, error: semicolonError }, website: ok });
  assert.equal(semicolonDuplicate.problems.filter((p) => p.includes("Threads 超過 480 字")).length, 1, "錯誤含分號時摘要仍不可重複");

  const multiSource = readFileSync(new URL("../src/lib/auto-multiplatform.ts", import.meta.url), "utf8");
  const redoSource = readFileSync(new URL("../src/lib/auto-redo.ts", import.meta.url), "utf8");
  assert.ok(multiSource.includes('(platform !== "instagram" || isInstagramEnabled())'), "IG 關閉時流水線不會要求 IG 平台");
  assert.ok(multiSource.includes('if (want("instagram") || (want("threads") && isInstagramEnabled()))'), "IG 關閉且只發 Threads 時不產生或渲染輪播圖卡");
  assert.ok(redoSource.includes('.filter((platform) => platform !== "instagram" || isInstagramEnabled())'), "IG 關閉後自動補稿不會重新產生 IG");
  assert.ok(multiSource.includes("const threadsSource = prepareThreadsSource(clean(stripTrailingHashtags(derivativeMaster)))"), "尾端 hashtag 必須在 Markdown 清理前移除，避免標籤詞被當成收尾句");
  assert.ok(multiSource.includes('checkSocialDrift(threadsSource, threads, "threads", { policySource: derivativeMaster })'), "CTA、禁用字與 hashtag 比對要保留母稿基準");
  assert.ok(multiSource.includes("const threadsFull = cleanThreads(parsed.threads)"), "Threads 輸出清理須保留未處理工作標記供既有品管阻擋");
  assert.ok(multiSource.includes("fitKeepingKeys(threadsFull, THREADS_MAX_CHARS, threadsKeep)"), "超長 Threads 只能移除中段非必留段落，不能硬切尾端");
  assert.ok(multiSource.includes("const instagramAlreadyAccepted = want(\"instagram\")"), "只重試 Threads 時採用重試輪播，已通過的 IG 輪播則保留");
  assert.ok(multiSource.includes('checkSocialDrift(threadsSource, threads, "threads", { policySource: derivativeMaster })'), "Threads 必留句使用清理後母稿，CTA、禁用字與 hashtag 使用母稿");
  assert.ok(!multiSource.includes('if (slides.length >= 2) bestSlides = slides'), "失敗重試不可覆寫先前成功平台對應的輪播圖卡");
  assert.ok(multiSource.includes("if (needThreads && !threadsError && !bestSlides.length && slides.length >= 2)"), "Threads 通過且尚無圖卡時才可採用該次輪播");
  assert.ok(multiSource.includes("threadsRequiredMinimumLength(threadsKeep)"), "必留內容超限要在呼叫模型前檢查");
  assert.ok(multiSource.includes("slideRedlineViolations(derived.slides, fullBrand)"), "圖卡渲染前也要執行品牌發布紅線檢查");
  assert.ok(multiSource.includes('derived.source === "ai" && want("threads")'), "機械備援不得進入品牌紅線重寫分支");

  const mixedFailure = summarize({
    derived: { source: "ai", note: "Threads 未排程：必留句缺失；IG 未排程：輪播張數不足" },
    instagram: { ok: false, error: "輪播張數不足" },
    threads: { ok: false, error: "必留句缺失" },
    website: ok,
  });
  assert.equal(mixedFailure.problems.filter((problem) => problem.includes("必留句缺失")).length, 1);
  assert.equal(mixedFailure.problems.filter((problem) => problem.includes("輪播張數不足")).length, 1);
  assert.ok(multiSource.includes('instagram 欄位請回傳空字串'), "只補 Threads 時不要求模型額外生成 IG 說明文");

  // FB 已送出後補官網，仍應把文章 ID 記回佇列，不可誤報官網生成失敗。
  const originalFetch = globalThis.fetch;
  let linkedUrl = "";
  let linkedBody: Record<string, unknown> = {};
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      linkedUrl = String(input);
      linkedBody = JSON.parse(String(init?.body));
      return Response.json([{ id: "queue-1" }]);
    }) as typeof fetch;
    await linkArticleToFacebookQueue({ url: "https://example.supabase.co", key: "test-only" }, "queue-1", "article-1");
    assert.ok(linkedUrl.includes("status=in.(pending,sent)"));
    assert.equal(linkedBody.article_id, "article-1");
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("auto-multiplatform tests passed");

}

main().catch((error) => { console.error(error); process.exit(1); });
