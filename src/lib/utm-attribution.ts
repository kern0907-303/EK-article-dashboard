export type SocialUtmPlatform = "facebook" | "instagram" | "threads";

const WEBSITE_LINK_RE = /https?:\/\/(?:www\.)?erickfirm\.com[^\s<>"'）)】》」』，。！？]+/gi;

/** Add campaign attribution to every Erick Firm link in a social post, preserving other query parameters. */
export function addWebsiteCampaignUtm(content: string, platform: SocialUtmPlatform, jobId: string): string {
  const campaign = String(jobId || "").trim();
  if (!campaign) return content;
  return content.replace(WEBSITE_LINK_RE, (rawUrl) => {
    try {
      const url = new URL(rawUrl);
      if (url.hostname !== "erickfirm.com" && url.hostname !== "www.erickfirm.com") return rawUrl;
      url.searchParams.set("utm_source", platform);
      url.searchParams.set("utm_campaign", campaign);
      return url.toString();
    } catch {
      return rawUrl;
    }
  });
}
