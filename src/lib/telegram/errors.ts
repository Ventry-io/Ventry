import { GrammyError, HttpError } from "grammy";

/**
 * Ventry's classification of Bot API failures. grammY errors never leave the Telegram module;
 * callers only see TelegramError.
 * - recipient_unreachable: blocked, kicked, deleted chat, no right to post. Definitely not delivered.
 * - invalid_request: Telegram rejected the payload (e.g. message too long, bad webhook URL).
 * - invalid_credentials: bot token revoked or wrong.
 * - chat_migrated: group became a supergroup; `migrateToChatId` is the new id.
 * - rate_limited: 429; `retryAfterSeconds` from Telegram. Definitely not delivered.
 * - delivery_unknown: 5xx, timeout or network error. The request may or may not have been executed.
 */
export type TelegramErrorKind =
  | "recipient_unreachable"
  | "invalid_request"
  | "invalid_credentials"
  | "chat_migrated"
  | "rate_limited"
  | "delivery_unknown";

export class TelegramError extends Error {
  override name = "TelegramError";
  constructor(
    readonly kind: TelegramErrorKind,
    readonly method: string,
    /** Telegram's description; never contains the token. */
    readonly description: string,
    readonly code?: number,
    readonly retryAfterSeconds?: number,
    readonly migrateToChatId?: bigint,
  ) {
    super(`Telegram ${method} failed: ${kind}${code ? ` (${code}: ${description})` : ` (${description})`}`);
  }

  /** false only when the request may have been executed by Telegram despite the error. */
  get definitelyNotDelivered() {
    return this.kind !== "delivery_unknown";
  }

  /** Serializes without the original error, whose request URL contains the bot token. */
  toJSON() {
    const { kind, method, description, code, retryAfterSeconds, migrateToChatId } = this;
    return { name: this.name, kind, method, description, code, retryAfterSeconds, migrateToChatId: migrateToChatId?.toString() };
  }
}

const UNREACHABLE =
  /chat not found|user not found|peer_id_invalid|not enough rights|have no rights|chat_write_forbidden|chat_restricted|need administrator rights|bot was kicked|group chat was deactivated|chat was deleted|user is deactivated/i;

/** Maps grammY errors to TelegramError; anything else (e.g. our own bugs) is returned unchanged. */
export function toTelegramError(error: unknown, method: string): unknown {
  if (error instanceof TelegramError) return error;
  if (error instanceof HttpError) return new TelegramError("delivery_unknown", method, "Network error or timeout");
  if (!(error instanceof GrammyError)) return error;

  const { error_code: code, description, parameters } = error;
  const make = (kind: TelegramErrorKind) =>
    new TelegramError(
      kind,
      method,
      description,
      code,
      kind === "rate_limited" ? (parameters.retry_after ?? 1) : undefined,
      kind === "chat_migrated" ? BigInt(parameters.migrate_to_chat_id as number) : undefined,
    );
  if (parameters.migrate_to_chat_id !== undefined) return make("chat_migrated");
  if (code === 429) return make("rate_limited");
  if (code === 401 || code === 404) return make("invalid_credentials");
  if (code === 403) return make("recipient_unreachable");
  if (code === 400) return make(UNREACHABLE.test(description) ? "recipient_unreachable" : "invalid_request");
  // Other 4xx (e.g. 409 conflicting getUpdates/webhook) were rejected, so nothing was executed.
  return make(code >= 400 && code < 500 ? "invalid_request" : "delivery_unknown");
}
