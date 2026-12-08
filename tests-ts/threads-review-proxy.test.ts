import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const proxy = readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8");
const reviewRoute = readFileSync(new URL("../src/app/api/threads/review/route.ts", import.meta.url), "utf8");

assert.match(proxy, /"\/api\/threads\/review"/u, "審稿 API 必須通過登入 proxy，使用單次 token 驗證");
assert.match(reviewRoute, /token:\s*String\(body\.token\s*\|\|\s*""\)/u, "審稿 API 必須從表單讀取單次 token");
