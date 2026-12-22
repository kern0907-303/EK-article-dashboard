import assert from "node:assert/strict";
import { SOCIAL_SYNC_STALE_HOURS, latestPlatformSync, staleSocialPlatforms } from "../src/lib/social-sync-health";

assert.equal(SOCIAL_SYNC_STALE_HOURS, 36);
const now = new Date("2026-12-22T12:00:00.000Z");
const logs = [
  { platform: "threads", status: "ok", run_at: "2026-12-20T23:00:00.000Z" },
  { platform: "threads", status: "error", run_at: "2026-12-22T11:00:00.000Z" },
  { platform: "instagram", status: "ok", run_at: "2026-12-22T10:30:00.000Z" },
];
assert.equal(latestPlatformSync(logs, "threads"), "2026-12-20T23:00:00.000Z", "error 不算成功同步");
assert.deepEqual(staleSocialPlatforms(logs, now), [{ platform: "threads", latest: "2026-12-20T23:00:00.000Z", ageHours: 37 }]);
assert.equal(staleSocialPlatforms([{ platform: "threads", status: "ok", run_at: "2026-12-22T12:00:00.000Z" }], now)[0]?.platform, "instagram", "沒有紀錄也要視為中斷");

console.log("social-sync-health tests passed");
