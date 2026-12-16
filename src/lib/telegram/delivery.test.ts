import { describe, expect, it } from "vitest";
import { decideTelegramRetry, defaultDeliveryPolicy, retryBackoffMs } from "./delivery";
import { TelegramError, type TelegramErrorKind } from "./errors";

const err = (kind: TelegramErrorKind, extra: { retryAfterSeconds?: number } = {}) =>
  new TelegramError(kind, "sendMessage", "x", 400, extra.retryAfterSeconds);

describe("defaultDeliveryPolicy", () => {
  it("is at-most-once for marketing and at-least-once for transactional messages", () => {
    expect(defaultDeliveryPolicy("MARKETING")).toBe("AT_MOST_ONCE");
    expect(defaultDeliveryPolicy("TRANSACTIONAL")).toBe("AT_LEAST_ONCE");
  });
});

describe("decideTelegramRetry", () => {
  it("never resends unclear deliveries under AT_MOST_ONCE", () => {
    expect(decideTelegramRetry(err("delivery_unknown"), { policy: "AT_MOST_ONCE", attempt: 1 })).toEqual({ action: "unconfirmed" });
  });

  it("resends unclear deliveries with backoff under AT_LEAST_ONCE, then stays unconfirmed", () => {
    expect(decideTelegramRetry(err("delivery_unknown"), { policy: "AT_LEAST_ONCE", attempt: 1 })).toEqual({ action: "retry", delayMs: 60_000 });
    expect(decideTelegramRetry(err("delivery_unknown"), { policy: "AT_LEAST_ONCE", attempt: 2 })).toEqual({ action: "retry", delayMs: 300_000 });
    expect(decideTelegramRetry(err("delivery_unknown"), { policy: "AT_LEAST_ONCE", attempt: 4 })).toEqual({ action: "unconfirmed" });
  });

  it("waits Telegram's retry_after for long rate limits, regardless of policy", () => {
    for (const policy of ["AT_MOST_ONCE", "AT_LEAST_ONCE"] as const) {
      expect(decideTelegramRetry(err("rate_limited", { retryAfterSeconds: 42 }), { policy, attempt: 1 })).toEqual({ action: "retry", delayMs: 42_000 });
    }
    expect(decideTelegramRetry(err("rate_limited", { retryAfterSeconds: 42 }), { policy: "AT_MOST_ONCE", attempt: 3, maxAttempts: 3 })).toEqual({
      action: "fail",
      reason: "rate_limited",
    });
  });

  it.each(["recipient_unreachable", "invalid_request", "invalid_credentials"] as const)("fails %s permanently", (kind) => {
    expect(decideTelegramRetry(err(kind), { policy: "AT_LEAST_ONCE", attempt: 1 })).toEqual({ action: "fail", reason: kind });
  });

  it("caps the backoff", () => {
    expect(retryBackoffMs(10)).toBe(2 * 60 * 60_000);
  });
});
