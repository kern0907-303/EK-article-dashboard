import assert from "node:assert/strict";
import { addWebsiteCampaignUtm } from "../src/lib/utm-attribution";

const jobId = "11111111-1111-4111-8111-111111111111";
const source = "看文章 https://erickfirm.com/insights/life-number/example/?source=fb-nas&funnel=cold。";
const tracked = addWebsiteCampaignUtm(source, "threads", jobId);
assert.match(tracked, /source=fb-nas/);
assert.match(tracked, /funnel=cold/);
assert.match(tracked, /utm_source=threads/);
assert.match(tracked, new RegExp(`utm_campaign=${jobId}`));
assert.equal(addWebsiteCampaignUtm("https://example.com/page", "facebook", jobId), "https://example.com/page");
assert.equal(addWebsiteCampaignUtm("https://erickfirm.com/insights/a/b", "threads", ""), "https://erickfirm.com/insights/a/b");
console.log("UTM attribution checks passed");
