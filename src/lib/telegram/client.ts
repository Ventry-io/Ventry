import { createHash } from "node:crypto";
import { autoRetry } from "@grammyjs/auto-retry";
import { Api } from "grammy";
import type { ApiClientOptions } from "grammy";
import { toTelegramError } from "./errors";

/** Bot API client per token. grammY stays an implementation detail of this module. */

export const REQUEST_TIMEOUT_SECONDS = 10;
/** 429s up to this wait are retried inline; longer ones surface as `rate_limited` for the dispatcher. */
export const INLINE_RATE_LIMIT_MAX_SECONDS = 10;
export const INLINE_RATE_LIMIT_RETRIES = 2;
/** Worst-case duration of one call incl. inline 429 retries. Dispatcher locks must outlive it. */
export const MAX_CALL_DURATION_MS =
  (REQUEST_TIMEOUT_SECONDS + INLINE_RATE_LIMIT_RETRIES * (INLINE_RATE_LIMIT_MAX_SECONDS + REQUEST_TIMEOUT_SECONDS)) * 1000;
/** Long-poll wait; must stay below REQUEST_TIMEOUT_SECONDS, which grammY applies to getUpdates as well. */
export const LONG_POLL_SECONDS = 8;
export const WEBHOOK_UPDATES = ["message", "my_chat_member"] as const;

export function createApi(token: string, client?: ApiClientOptions) {
  const api = new Api(token, { timeoutSeconds: REQUEST_TIMEOUT_SECONDS, ...client });
  api.config.use(
    autoRetry({
      maxDelaySeconds: INLINE_RATE_LIMIT_MAX_SECONDS,
      maxRetryAttempts: INLINE_RATE_LIMIT_RETRIES,
      // 5xx and network errors are ambiguous for sendMessage (not idempotent): the dispatcher decides.
      rethrowInternalServerErrors: true,
      rethrowHttpErrors: true,
    }),
  );
  return api;
}

const CACHE_MAX = 50;
const CACHE_TTL_MS = 15 * 60_000;
// Keyed by token hash: a rotated token gets a fresh client, the stale one ages out or is forgotten.
const cache = new Map<string, { api: Api; expiresAt: number }>();
const keyOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** Internal to the Telegram module; exported for tests. */
export function apiFor(token: string) {
  const key = keyOf(token);
  const hit = cache.get(key);
  cache.delete(key);
  if (hit && hit.expiresAt > Date.now()) {
    cache.set(key, hit); // LRU: most recently used last
    return hit.api;
  }
  const api = createApi(token);
  cache.set(key, { api, expiresAt: Date.now() + CACHE_TTL_MS });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return api;
}

/** Drop the client of a replaced or deleted bot token. */
export const forgetToken = (token: string) => void cache.delete(keyOf(token));
export const cachedClientCount = () => cache.size;

async function call<T>(token: string, method: string, run: (api: Api) => Promise<T>): Promise<T> {
  try {
    return await run(apiFor(token));
  } catch (error) {
    throw toTelegramError(error, method);
  }
}

export const telegram = {
  getMe: (token: string) => call(token, "getMe", (api) => api.getMe()),
  setWebhook: (token: string, url: string, secret: string) =>
    call(token, "setWebhook", (api) => api.setWebhook(url, { secret_token: secret, allowed_updates: WEBHOOK_UPDATES, drop_pending_updates: true })),
  deleteWebhook: (token: string) => call(token, "deleteWebhook", (api) => api.deleteWebhook()),
  getUpdates: (token: string, offset: number) =>
    call(token, "getUpdates", (api) => api.getUpdates({ offset, timeout: LONG_POLL_SECONDS, allowed_updates: WEBHOOK_UPDATES })),
  leaveChat: (token: string, chatId: bigint) => call(token, "leaveChat", (api) => api.leaveChat(chatId.toString())),
  /** Plain text; returns Telegram's message id. */
  sendText: (token: string, chatId: bigint | number, text: string) =>
    call(token, "sendMessage", async (api) =>
      String((await api.sendMessage(chatId.toString(), text, { link_preview_options: { is_disabled: true } })).message_id),
    ),
};
