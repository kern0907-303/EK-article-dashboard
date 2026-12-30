import assert from "node:assert/strict";
import { DELIVERY_RETRY_ATTEMPT_MARKER, DELIVERY_RETRY_EXHAUSTED_MARKER, DELIVERY_SYSTEM_HOLD_MARKER, DELIVERY_UNKNOWN_MARKER, deliveryRetryCount, deliveryRetryEligible, deliveryRetryExhausted, deliveryRetrySuppressed, nextThreadsNotificationSlot } from "../src/lib/threads-notification-recovery";

assert.equal(deliveryRetryExhausted(`失敗：${DELIVERY_RETRY_EXHAUSTED_MARKER}：ECONNRESET`), true);
assert.equal(deliveryRetryExhausted("第一次通知失敗"), false);
assert.equal(deliveryRetrySuppressed(`${DELIVERY_UNKNOWN_MARKER}：cause.code=ECONNRESET`), true);
assert.equal(deliveryRetrySuppressed("5xx 通知失敗"), false);
assert.equal(deliveryRetryEligible(`${DELIVERY_SYSTEM_HOLD_MARKER}：5xx`), true);
assert.equal(deliveryRetryEligible(`${DELIVERY_SYSTEM_HOLD_MARKER}：${DELIVERY_UNKNOWN_MARKER}`), true);
assert.equal(deliveryRetryCount(`${DELIVERY_RETRY_ATTEMPT_MARKER}；通知重送第2晚失敗`), 2);
assert.equal(deliveryRetryExhausted("通知重送第3晚失敗：ETIMEDOUT"), true);
assert.equal(deliveryRetryEligible(`${DELIVERY_RETRY_ATTEMPT_MARKER}；通知重送第2晚失敗`), true);

const now = new Date("2026-12-22T01:00:00.000Z"); // 台北 09:00
const first = nextThreadsNotificationSlot("nas", now, []);
assert.equal(first?.date, "2026-12-23");
assert.equal(first?.scheduledAt, "2026-12-22T22:10:00.000Z");
const next = nextThreadsNotificationSlot("nas", now, ["2026-12-23", "2026-12-24"]);
assert.equal(next?.date, "2026-12-25");
assert.equal(next?.scheduledAt, "2026-12-24T22:10:00.000Z");
const full = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10));
assert.equal(nextThreadsNotificationSlot("abl", now, full), null);

console.log("threads-notification-recovery tests passed");
