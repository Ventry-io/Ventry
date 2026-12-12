import type { TelegramError, TelegramErrorKind } from "./errors";

/**
 * What the dispatcher does when a Telegram send fails with an unclear outcome (`delivery_unknown`).
 * AT_MOST_ONCE never resends (no duplicates, a message may be missing);
 * AT_LEAST_ONCE resends with backoff (no gaps, a message may arrive twice).
 */
export type DeliveryPolicy = "AT_MOST_ONCE" | "AT_LEAST_ONCE";

/** Default mapping; callers may pass any policy regardless of category. */
export const defaultDeliveryPolicy = (category: "TRANSACTIONAL" | "MARKETING"): DeliveryPolicy =>
  category === "MARKETING" ? "AT_MOST_ONCE" : "AT_LEAST_ONCE";

export type DeliveryDecision =
  /** Definitely not delivered yet; send again after `delayMs`. */
  | { action: "retry"; delayMs: number }
  /** Definitely not delivered and resending will not help. */
  | { action: "fail"; reason: TelegramErrorKind }
  /** May have arrived; do not resend. Track separately from failures. */
  | { action: "unconfirmed" };

export const DEFAULT_MAX_ATTEMPTS = 4;
const MAX_BACKOFF_MS = 2 * 60 * 60_000;

/** 1m, 5m, 25m, ... capped at 2h. `attempt` is 1-based. */
export const retryBackoffMs = (attempt: number) => Math.min(60_000 * 5 ** Math.max(attempt - 1, 0), MAX_BACKOFF_MS);

/**
 * Decides the next step after a failed send. `attempt` counts attempts made so far, including the
 * failed one. Long 429 waits come here because the client only retries short ones inline.
 */
export function decideTelegramRetry(
  error: TelegramError,
  { policy, attempt, maxAttempts = DEFAULT_MAX_ATTEMPTS }: { policy: DeliveryPolicy; attempt: number; maxAttempts?: number },
): DeliveryDecision {
  const attemptsLeft = attempt < maxAttempts;
  switch (error.kind) {
    case "rate_limited":
      return attemptsLeft ? { action: "retry", delayMs: Math.max(error.retryAfterSeconds ?? 1, 1) * 1000 } : { action: "fail", reason: error.kind };
    case "chat_migrated": // the send path already followed one migration; another one is rare but safe to retry
      return attemptsLeft ? { action: "retry", delayMs: 0 } : { action: "fail", reason: error.kind };
    case "delivery_unknown":
      return policy === "AT_LEAST_ONCE" && attemptsLeft ? { action: "retry", delayMs: retryBackoffMs(attempt) } : { action: "unconfirmed" };
    default:
      return { action: "fail", reason: error.kind };
  }
}
