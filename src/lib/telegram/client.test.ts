// @vitest-environment node
import { GrammyError, HttpError } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { apiFor, cachedClientCount, createApi, forgetToken, INLINE_RATE_LIMIT_MAX_SECONDS, LONG_POLL_SECONDS, MAX_CALL_DURATION_MS, REQUEST_TIMEOUT_SECONDS } from "./client";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz_0123";
const ok = { ok: true, result: { message_id: 7, date: 0, chat: { id: 1, type: "private", first_name: "A" } } };
const fail = (error_code: number, description: string, parameters?: object) => ({ ok: false, error_code, description, parameters });

/** Real grammY client + auto-retry config against a scripted transport. */
function apiWith(...responses: Array<object | Error>) {
  const fetch = vi.fn(async () => {
    const next = responses.shift() ?? ok;
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next), { headers: { "content-type": "application/json" } });
  });
  return { api: createApi(TOKEN, { fetch: fetch as unknown as typeof globalThis.fetch }), fetch };
}

describe("grammY client retry policy", () => {
  it("retries short rate limits inline", async () => {
    const { api, fetch } = apiWith(fail(429, "Too Many Requests: retry after 0", { retry_after: 0 }), ok);
    await expect(api.sendMessage(1, "hi")).resolves.toMatchObject({ message_id: 7 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("gives up on rate limits after the inline retry budget", async () => {
    const limited = () => fail(429, "Too Many Requests: retry after 0", { retry_after: 0 });
    const { api, fetch } = apiWith(limited(), limited(), limited(), limited());
    await expect(api.sendMessage(1, "hi")).rejects.toBeInstanceOf(GrammyError);
    expect(fetch).toHaveBeenCalledTimes(3); // 1 + 2 retries
  });

  it("hands long rate limits to the dispatcher without waiting", async () => {
    const { api, fetch } = apiWith(fail(429, "Too Many Requests: retry after 60", { retry_after: INLINE_RATE_LIMIT_MAX_SECONDS + 50 }));
    await expect(api.sendMessage(1, "hi")).rejects.toMatchObject({ error_code: 429, parameters: { retry_after: 60 } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["5xx", fail(500, "Internal Server Error")],
    ["chat migration", fail(400, "Bad Request: group chat was upgraded to a supergroup chat", { migrate_to_chat_id: -100123 })],
    ["permanent error", fail(403, "Forbidden: bot was blocked by the user")],
  ])("never resends after a %s (sendMessage is not idempotent)", async (_label, response) => {
    const { api, fetch } = apiWith(response, ok);
    await expect(api.sendMessage(1, "hi")).rejects.toBeInstanceOf(GrammyError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never resends after a network error", async () => {
    const { api, fetch } = apiWith(new Error("ECONNRESET"), ok);
    await expect(api.sendMessage(1, "hi")).rejects.toBeInstanceOf(HttpError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps long polling inside the request timeout and bounds a call well below dispatcher locks", () => {
    expect(LONG_POLL_SECONDS).toBeLessThan(REQUEST_TIMEOUT_SECONDS);
    expect(MAX_CALL_DURATION_MS).toBe(50_000);
    expect(MAX_CALL_DURATION_MS).toBeLessThan(10 * 60_000); // #139 STALE_LOCK_MS
  });
});

describe("client cache", () => {
  const tokenN = (n: number) => `${100000 + n}:AAH-abcdefghijklmnopqrstuvwxyz_0123`;

  it("reuses clients, is bounded and forgets rotated or deleted tokens", () => {
    expect(apiFor(tokenN(0))).toBe(apiFor(tokenN(0)));
    for (let n = 0; n < 60; n++) apiFor(tokenN(n));
    expect(cachedClientCount()).toBe(50);
    const before = apiFor(tokenN(59));
    forgetToken(tokenN(59));
    expect(cachedClientCount()).toBe(49);
    expect(apiFor(tokenN(59))).not.toBe(before);
  });

  it("expires clients after their lifetime", () => {
    vi.useFakeTimers();
    try {
      const first = apiFor(tokenN(100));
      vi.advanceTimersByTime(16 * 60_000);
      expect(apiFor(tokenN(100))).not.toBe(first);
    } finally {
      vi.useRealTimers();
    }
  });
});
