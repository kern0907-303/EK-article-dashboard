export const SOCIAL_SYNC_STALE_HOURS = 36;

export type SyncLogLike = { platform?: string | null; status?: string | null; run_at?: string | null };

export function latestPlatformSync(logs: readonly SyncLogLike[], platform: "threads" | "instagram"): string | null {
  const times = logs
    .filter((row) => row.platform?.toLowerCase() === platform && ["ok", "partial", "success"].includes(String(row.status || "").toLowerCase()))
    .map((row) => row.run_at || "")
    .filter((value) => Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  return times[0] || null;
}

export function staleSocialPlatforms(logs: readonly SyncLogLike[], now = new Date()): Array<{ platform: "threads" | "instagram"; latest: string | null; ageHours: number | null }> {
  return (["threads", "instagram"] as const).flatMap((platform) => {
    const latest = latestPlatformSync(logs, platform);
    const ageHours = latest ? (now.getTime() - Date.parse(latest)) / 3_600_000 : null;
    return latest === null || ageHours === null || ageHours > SOCIAL_SYNC_STALE_HOURS ? [{ platform, latest, ageHours }] : [];
  });
}
