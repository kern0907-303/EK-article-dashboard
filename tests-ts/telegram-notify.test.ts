import assert from "node:assert/strict";
import { sendTelegramMessage, TelegramNotificationError } from "../src/lib/telegram-notify";

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
const fail = (status: number, payload: Record<string, unknown> = {}) => new Response(JSON.stringify({ ok: false, ...payload }), { status, headers: { "content-type": "application/json" } });

async function main() {
{
  let calls = 0;
  const waits: number[] = [];
  await sendTelegramMessage({ token: "TOKEN", chatId: "CHAT", message: "x", fetchImpl: async () => (++calls === 1 ? fail(429, { parameters: { retry_after: 3 } }) : ok()), sleep: async (ms) => { waits.push(ms); } });
  assert.equal(calls, 2, "429 後應重試一次");
  assert.deepEqual(waits, [3000], "429 使用 retry_after，且不超過 20 秒");
}

{
  let calls = 0;
  const waits: number[] = [];
  await sendTelegramMessage({ token: "TOKEN", chatId: "CHAT", message: "x", fetchImpl: async () => (++calls === 1 ? fail(503) : ok()), sleep: async (ms) => { waits.push(ms); } });
  assert.equal(calls, 2, "5xx 後應重試");
  assert.deepEqual(waits, [2000]);
}

{
  let calls = 0;
  await assert.rejects(
    sendTelegramMessage({
      token: "TOKEN", chatId: "CHAT", message: "x",
      fetchImpl: async () => { calls += 1; throw Object.assign(new Error("timeout"), { name: "TimeoutError", cause: { code: "ETIMEDOUT" } }); },
      sleep: async () => undefined,
    }),
    (error: unknown) => error instanceof TelegramNotificationError && error.unknownDelivery && error.causeCode === "ETIMEDOUT" && String(error.message).includes("cause.code=ETIMEDOUT"),
  );
  assert.equal(calls, 1, "逾時結果不明，不重送");
}

{
  let calls = 0;
  const waits: number[] = [];
  await sendTelegramMessage({
    token: "TOKEN", chatId: "CHAT", message: "x",
    fetchImpl: async () => { calls += 1; if (calls < 3) throw Object.assign(new Error("connect timeout"), { cause: { code: "ETIMEDOUT", syscall: "connect" } }); return ok(); },
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.equal(calls, 3, "連線建立的 ETIMEDOUT 應重試，不應當成已送達不明");
  assert.deepEqual(waits, [2000, 6000]);
}

{
  let calls = 0;
  const aggregate = new AggregateError([
    Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT", syscall: "connect" }),
    Object.assign(new Error("connect refused"), { code: "ECONNREFUSED", syscall: "connect" }),
  ], "fetch failed");
  await sendTelegramMessage({
    token: "TOKEN", chatId: "CHAT", message: "x",
    fetchImpl: async () => { calls += 1; if (calls < 3) throw aggregate; return ok(); },
    sleep: async () => undefined,
  });
  assert.equal(calls, 3, "AggregateError 內全是連線建立錯誤時應重試");
}

{
  let calls = 0;
  const waits: number[] = [];
  await sendTelegramMessage({
    token: "TOKEN", chatId: "CHAT", message: "x",
    fetchImpl: async () => { calls += 1; if (calls === 1) throw Object.assign(new Error("refused"), { cause: { code: "ECONNREFUSED" } }); return ok(); },
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.equal(calls, 2, "連線尚未建立可重試");
  assert.deepEqual(waits, [2000]);
}

{
  let calls = 0;
  await assert.rejects(
    sendTelegramMessage({
      token: "TOKEN", chatId: "CHAT", message: "x",
      fetchImpl: async () => { calls += 1; throw Object.assign(new Error("reset"), { cause: { code: "ECONNRESET" } }); },
      sleep: async () => undefined,
    }),
    (error: unknown) => error instanceof TelegramNotificationError && error.unknownDelivery && error.causeCode === "ECONNRESET",
  );
  assert.equal(calls, 1, "連線中途斷掉可能已送達，不重送");
}

{
  let calls = 0;
  await sendTelegramMessage({
    token: "TOKEN", chatId: "CHAT", message: "x",
    fetchImpl: async () => { calls += 1; throw Object.assign(new Error("connect timeout"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }); },
    sleep: async () => undefined,
  }).catch((error: unknown) => {
    assert.ok(error instanceof TelegramNotificationError && error.retryable, "連線建立逾時可重試");
  });
  assert.equal(calls, 3, "UND_ERR_CONNECT_TIMEOUT 應按連線建立失敗重試三次");
}

{
  let calls = 0;
  const waits: number[] = [];
  await assert.rejects(
    sendTelegramMessage({
      token: "TOKEN", chatId: "CHAT", message: "x",
      fetchImpl: async () => { calls += 1; return fail(429, { parameters: { retry_after: 25 } }); },
      sleep: async (ms) => { waits.push(ms); },
    }),
    (error: unknown) => error instanceof TelegramNotificationError && !error.retryable && String(error.message).includes("超過 20 秒"),
  );
  assert.equal(calls, 1, "超過 20 秒的限流不在本輪提前重送");
  assert.deepEqual(waits, []);
}

{
  let calls = 0;
  await assert.rejects(
    sendTelegramMessage({
      token: "TOKEN", chatId: "CHAT", message: "x",
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return fail(500);
        throw Object.assign(new Error("refused"), { cause: { code: "ECONNREFUSED" } });
      },
      sleep: async () => undefined,
    }),
    (error: unknown) => error instanceof TelegramNotificationError && error.unknownDelivery,
  );
  assert.equal(calls, 3, "曾遇到 5xx 後即使後續是連線錯誤也要保留結果不明");
}

{
  let calls = 0;
  const waits: number[] = [];
  await assert.rejects(
    sendTelegramMessage({ token: "TOKEN", chatId: "CHAT", message: "x", fetchImpl: async () => { calls += 1; return fail(500); }, sleep: async (ms) => { waits.push(ms); } }),
    (error: unknown) => error instanceof TelegramNotificationError && error.retryable && error.unknownDelivery && error.status === 500,
  );
  assert.equal(calls, 3, "三次 5xx 後才失敗");
  assert.deepEqual(waits, [2000, 6000]);
}

{
  let calls = 0;
  const waits: number[] = [];
  await assert.rejects(
    sendTelegramMessage({
      token: "TOKEN", chatId: "CHAT", message: "x",
      fetchImpl: async () => { calls += 1; throw new TypeError("fetch failed"); },
      sleep: async (ms) => { waits.push(ms); },
    }),
    (error: unknown) => error instanceof TelegramNotificationError && error.retryable && !error.unknownDelivery,
  );
  assert.equal(calls, 3, "泛型 fetch failed 應重試三次");
  assert.deepEqual(waits, [2000, 6000], "fetch failed 使用遞增等待");
}

console.log("telegram-notify tests passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
