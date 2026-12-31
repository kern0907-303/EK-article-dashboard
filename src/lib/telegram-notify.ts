import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

export type TelegramFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// Native fetch uses Node's global auto-select-family connector. Render was
// occasionally spending its short default IPv6/IPv4 connection-attempt window
// before Telegram returned a response, so widen that connection-establishment
// window once for this process. The request AbortSignal still bounds the whole
// Telegram call separately.
const TELEGRAM_CONNECT_ATTEMPT_TIMEOUT_MS = 5_000;
let telegramConnectTimeoutConfigured = false;
function configureTelegramConnectTimeout(): void {
  if (telegramConnectTimeoutConfigured) return;
  setDefaultAutoSelectFamilyAttemptTimeout(TELEGRAM_CONNECT_ATTEMPT_TIMEOUT_MS);
  telegramConnectTimeoutConfigured = true;
}

const CONNECTION_ESTABLISHMENT_CODES = new Set([
  "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EADDRNOTAVAIL", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT",
]);

const safeText = (value: unknown): string => String(value || "")
  .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[已遮蔽]")
  .replace(/AIzaSy[A-Za-z0-9_-]{8,}/g, "[已遮蔽]")
  .replace(/Bearer\s+\S+/gi, "Bearer [已遮蔽]")
  .replace(/[\r\n\t]+/g, " ")
  .slice(0, 240);

function errorNodes(error: unknown, seen = new Set<unknown>()): unknown[] {
  if (!error || typeof error !== "object" || seen.has(error)) return [];
  seen.add(error);
  const value = error as { cause?: unknown; errors?: unknown[] };
  return [error, ...errorNodes(value.cause, seen), ...(Array.isArray(value.errors) ? value.errors.flatMap((child) => errorNodes(child, seen)) : [])];
}

export function errorCauseCode(error: unknown): string | null {
  for (const item of errorNodes(error)) {
    const value = item as { code?: unknown };
    if (typeof value.code === "string" && value.code) return value.code;
  }
  return null;
}

export function errorCauseSyscall(error: unknown): string | null {
  for (const item of errorNodes(error)) {
    const value = item as { syscall?: unknown };
    if (typeof value.syscall === "string" && value.syscall) return value.syscall;
  }
  return null;
}

function nodeIsConnectionEstablishmentFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: unknown; syscall?: unknown; errors?: unknown[] };
  const code = typeof value.code === "string" ? value.code : "";
  const syscall = typeof value.syscall === "string" ? value.syscall : "";
  if (syscall === "connect" && (code === "ETIMEDOUT" || CONNECTION_ESTABLISHMENT_CODES.has(code))) return true;
  if (Array.isArray(value.errors) && value.errors.length > 0) {
    return value.errors.every((child) => nodeIsConnectionEstablishmentFailure(child));
  }
  return false;
}

export function isConnectionEstablishmentTimeout(error: unknown): boolean {
  const code = errorCauseCode(error);
  return code === "ETIMEDOUT" && (errorCauseSyscall(error) === "connect" || errorNodes(error).some(nodeIsConnectionEstablishmentFailure));
}

function isTimeout(error: unknown): boolean {
  const value = error as { name?: unknown; code?: unknown } | null;
  const name = String(value?.name || "");
  const code = errorCauseCode(error);
  return !isConnectionEstablishmentTimeout(error) && (name === "AbortError" || name === "TimeoutError" || code === "ETIMEDOUT");
}

function isEstablishmentFailure(error: unknown): boolean {
  const code = errorCauseCode(error);
  if (code && CONNECTION_ESTABLISHMENT_CODES.has(code)) return true;
  if (isConnectionEstablishmentTimeout(error)) return true;
  // Node's undici reports a request that never obtained a response as the
  // generic `fetch failed`. Treat that as an establishment failure so a
  // transient Render egress failure receives the same three-attempt retry.
  const message = error instanceof Error ? error.message : String(error || "");
  return /^fetch failed$/iu.test(message.trim());
}

export class TelegramNotificationError extends Error {
  readonly retryable: boolean;
  readonly unknownDelivery: boolean;
  readonly causeCode: string | null;
  readonly causeSyscall: string | null;
  readonly status: number | null;

  constructor(message: string, options: { retryable: boolean; unknownDelivery?: boolean; causeCode?: string | null; causeSyscall?: string | null; status?: number | null }) {
    super(message);
    this.name = "TelegramNotificationError";
    this.retryable = options.retryable;
    this.unknownDelivery = options.unknownDelivery === true;
    this.causeCode = options.causeCode || null;
    this.causeSyscall = options.causeSyscall || null;
    this.status = options.status ?? null;
  }
}

async function responsePayload(response: Response): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await response.json();
    return data && typeof data === "object" ? data as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function retryAfterMs(payload: Record<string, unknown>): number | null {
  const parameters = payload.parameters && typeof payload.parameters === "object" ? payload.parameters as Record<string, unknown> : {};
  const seconds = Number(parameters.retry_after);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

function delayFor(attempt: number, retryAfter: number | null): number {
  return retryAfter === null ? (attempt === 0 ? 2_000 : 6_000) : retryAfter;
}

/**
 * Telegram sendMessage with three attempts. Only DNS/connect failures and 429/5xx
 * are retried. Timeouts and mid-stream failures are deliberately not retried because
 * Telegram may already have accepted the message.
 */
export async function sendTelegramMessage(input: {
  token: string;
  chatId: string;
  message: string;
  fetchImpl?: TelegramFetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}): Promise<{ attempts: number }> {
  configureTelegramConnectTimeout();
  const fetchImpl = input.fetchImpl || fetch;
  const sleep = input.sleep || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = input.timeoutMs || 20_000;
  let last: TelegramNotificationError | null = null;
  let ambiguousDelivery = false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${input.token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: input.chatId, text: input.message, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const payload = await responsePayload(response);
      if (response.ok && payload.ok !== false) return { attempts: attempt + 1 };
      const status = response.status || 0;
      const retryable = status === 429 || status >= 500;
      if (status >= 500) ambiguousDelivery = true;
      const description = safeText(payload.description || `HTTP ${status}`);
      const retryAfter = status === 429 ? retryAfterMs(payload) : null;
      if (status === 429 && retryAfter !== null && retryAfter > 20_000) {
        throw new TelegramNotificationError(`Telegram 通知限流，retry_after 超過 20 秒，留待下一輪重送`, {
          retryable: false, status, causeCode: null,
        });
      }
      last = new TelegramNotificationError(`Telegram 通知失敗（${status}）：${description}`, {
        retryable, unknownDelivery: status >= 500 && attempt >= 2, status, causeCode: null,
      });
      if (retryable && attempt < 2) await sleep(delayFor(attempt, retryAfter));
      else throw last;
    } catch (error) {
      if (error instanceof TelegramNotificationError) {
        if (error.retryable && attempt < 2) continue;
        if (ambiguousDelivery && !error.unknownDelivery) {
          throw new TelegramNotificationError(error.message, {
            retryable: error.retryable, unknownDelivery: true, status: error.status, causeCode: error.causeCode, causeSyscall: error.causeSyscall,
          });
        }
        throw error;
      }
      const causeCode = errorCauseCode(error);
      const causeSyscall = errorCauseSyscall(error);
      const timeout = isTimeout(error);
      const retryable = !timeout && isEstablishmentFailure(error);
      const unknownDelivery = ambiguousDelivery || !retryable;
      const details = [causeCode && `cause.code=${causeCode}`, causeSyscall && `cause.syscall=${causeSyscall}`].filter(Boolean).join(", ");
      const detailText = details ? `（${details}）` : "";
      last = new TelegramNotificationError(
        timeout ? `Telegram 通知逾時${detailText}，結果不明` : `Telegram 通知連線失敗${detailText}，${unknownDelivery ? "結果不明" : "可重試"}`,
        { retryable, unknownDelivery, causeCode, causeSyscall },
      );
      if (retryable && attempt < 2) {
        await sleep(delayFor(attempt, null));
        continue;
      }
      throw last;
    }
  }
  throw last || new TelegramNotificationError("Telegram 通知失敗", { retryable: false, unknownDelivery: true });
}

export function telegramErrorReason(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error);
  const code = errorCauseCode(error);
  const syscall = errorCauseSyscall(error);
  const details = [code && !value.includes(code) ? `cause.code=${code}` : "", syscall && !value.includes(syscall) ? `cause.syscall=${syscall}` : ""].filter(Boolean).join(", ");
  const suffix = details ? `（${details}）` : "";
  return `${safeText(value)}${suffix}`.slice(0, 500);
}

export function telegramDeliveryUnknown(error: unknown): boolean {
  return Boolean((error as { unknownDelivery?: unknown } | null)?.unknownDelivery);
}

export function notificationStateUnknown(error: unknown): boolean {
  return Boolean((error as { stateUnknown?: unknown } | null)?.stateUnknown);
}
