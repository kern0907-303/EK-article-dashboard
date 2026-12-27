import { NextRequest, NextResponse } from "next/server";
import { runOpeningExperiments, ingestSnapshots, isCronAuthorized, isExperimentEnabled, sendCalibrationAlerts, sendSocialSyncStaleAlerts } from "@/lib/experiment-server";
import { runDailyThreadsSeedProcess } from "@/lib/threads-fb-seed-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 每天一次由 Supabase pg_cron 呼叫（Bearer EXPERIMENT_CRON_SECRET）。
 * 讀取 n8n 已同步的成效資料，將發文後 7 天內 Threads / IG / FB 貼文對回佇列並寫入 post_snapshots，之後建立符合條件的 Threads 種子草稿。
 * 不會觸發任何額外的 n8n 同步，只讀一次成效資料出口。
 */
export async function POST(req: NextRequest) {
  if (!isExperimentEnabled()) return NextResponse.json({ error: "成效回流未啟用" }, { status: 404 });
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "未授權" }, { status: 401 });
  try {
    const snapshot = await ingestSnapshots();
    const opening = await runOpeningExperiments().catch(() => ({ enabled: true, error: "開頭實驗處理失敗" }));
    const syncHealth = await sendSocialSyncStaleAlerts();
    // 同一個每日排程在寫入指標後選 Threads 種子並建立 FB 草稿；不重複匯入快照。
    const seedProcess = await runDailyThreadsSeedProcess(new Date(), { snapshotsAlreadySynced: true });
    // 校正警示（停滯、對照組勝出、組合用完）；失敗只記錄，不影響快照結果
    const calibration = await sendCalibrationAlerts();
    return NextResponse.json({ success: true, ...snapshot, opening, syncHealth, seedProcess, calibration });
  } catch (error) {
    const message = error instanceof Error ? error.message : "快照失敗";
    console.error("[experiment] snapshot failed:", message);
    return NextResponse.json({ error: message.slice(0, 280) }, { status: 502 });
  }
}
