// @vitest-environment node
import { GrammyError, HttpError } from "grammy";
import { describe, expect, it } from "vitest";
import { TelegramError, toTelegramError } from "./errors";

const TOKEN = "123456789:AAH-secret-token-abcdefghijklmnopqrstu";
const apiError = (error_code: number, description: string, parameters = {}) =>
  new GrammyError("Call to 'sendMessage' failed!", { ok: false, error_code, description, parameters }, "sendMessage", { chat_id: 1, text: "hi" });
const classify = (error: unknown) => toTelegramError(error, "sendMessage") as TelegramError;

describe("toTelegramError", () => {
  it.each([
    [403, "Forbidden: bot was blocked by the user", "recipient_unreachable"],
    [403, "Forbidden: bot was kicked from the group chat", "recipient_unreachable"],
    [403, "Forbidden: user is deactivated", "recipient_unreachable"],
    [400, "Bad Request: chat not found", "recipient_unreachable"],
    [400, "Bad Request: not enough rights to send text messages to the chat", "recipient_unreachable"],
    [400, "Bad Request: CHAT_WRITE_FORBIDDEN", "recipient_unreachable"],
    [400, "Bad Request: message is too long", "invalid_request"],
    [400, "Bad Request: can't parse entities: unsupported start tag", "invalid_request"],
    [400, "Bad Request: bad webhook: HTTPS url must be provided for webhook", "invalid_request"],
    [401, "Unauthorized", "invalid_credentials"],
    [404, "Not Found", "invalid_credentials"],
    [409, "Conflict: can't use getUpdates method while webhook is active", "invalid_request"],
    [500, "Internal Server Error", "delivery_unknown"],
    [502, "Bad Gateway", "delivery_unknown"],
  ] as const)("%i %s -> %s", (code, description, kind) => {
    const error = classify(apiError(code, description));
    expect(error).toBeInstanceOf(TelegramError);
    expect(error.kind).toBe(kind);
    expect(error.code).toBe(code);
    expect(error.definitelyNotDelivered).toBe(kind !== "delivery_unknown");
  });

  it("reads retry_after for rate limits", () => {
    const error = classify(apiError(429, "Too Many Requests: retry after 35", { retry_after: 35 }));
    expect(error).toMatchObject({ kind: "rate_limited", retryAfterSeconds: 35, definitelyNotDelivered: true });
  });

  it("detects chat migrations before the generic 400 handling", () => {
    const error = classify(apiError(400, "Bad Request: group chat was upgraded to a supergroup chat", { migrate_to_chat_id: -1001234567890 }));
    expect(error).toMatchObject({ kind: "chat_migrated", migrateToChatId: -1001234567890n });
  });

  it("treats network errors and timeouts as unclear delivery", () => {
    expect(classify(new HttpError("Network request for 'sendMessage' failed!", new Error("socket hang up"))).kind).toBe("delivery_unknown");
  });

  it("never exposes the bot token from wrapped network errors", () => {
    const inner = new Error(`request to https://api.telegram.org/bot${TOKEN}/sendMessage failed, reason: ECONNRESET`);
    const error = classify(new HttpError("Network request for 'sendMessage' failed!", inner));
    for (const text of [error.message, String(error), JSON.stringify(error), error.stack ?? ""]) expect(text).not.toContain(TOKEN);
    expect(error.cause).toBeUndefined();
  });

  it("does not carry the request payload (message text, chat id)", () => {
    expect(JSON.stringify(classify(apiError(400, "Bad Request: message is too long")))).not.toContain("\"text\"");
  });

  it("passes non-Telegram errors through unchanged", () => {
    const bug = new TypeError("boom");
    expect(toTelegramError(bug, "sendMessage")).toBe(bug);
  });
});
