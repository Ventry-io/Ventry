// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  chat: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  sendText: vi.fn(),
  orgBot: vi.fn(),
  official: vi.fn(),
}));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { telegramChat: m.chat } }));
vi.mock("./client", () => ({ telegram: { sendText: m.sendText } }));
vi.mock("./bots", () => ({ botForOrganization: m.orgBot, officialBot: m.official }));
import { TelegramError, type TelegramErrorKind } from "./errors";
import { sendTelegramMessage, sendTelegramToUser } from "./send";

const official = { key: "official", telegramId: 1n, token: "official-token" };
const orgBot = { key: "b", telegramId: 2n, token: "org-token" };
const chat = { id: "c1", chatId: -500n };
const fail = (kind: TelegramErrorKind, migrateToChatId?: bigint) => new TelegramError(kind, "sendMessage", "x", 400, undefined, migrateToChatId);
const send = () => sendTelegramMessage(official as never, chat, "Hi");

beforeEach(() => {
  vi.clearAllMocks();
  m.official.mockReturnValue(official);
  m.sendText.mockResolvedValue("7");
  m.chat.findUnique.mockResolvedValue(null);
});

describe("sendTelegramToUser", () => {
  it("prefers the organization bot when the user started it", async () => {
    m.orgBot.mockResolvedValue(orgBot);
    m.chat.findMany.mockResolvedValue([{ id: "c1", chatId: 10n, botId: 1n }, { id: "c2", chatId: 10n, botId: 2n }]);
    expect(await sendTelegramToUser("u", "Hi", "org")).toBe("7");
    expect(m.sendText).toHaveBeenCalledWith("org-token", 10n, "Hi");
  });

  it("falls back to the official bot, and returns null when unreachable", async () => {
    m.orgBot.mockResolvedValue(orgBot);
    m.chat.findMany.mockResolvedValue([{ id: "c1", chatId: 10n, botId: 1n }]);
    await sendTelegramToUser("u", "Hi", "org");
    expect(m.sendText).toHaveBeenCalledWith("official-token", 10n, "Hi");
    m.chat.findMany.mockResolvedValue([]);
    expect(await sendTelegramToUser("u", "Hi", "org")).toBeNull();
  });
});

describe("sendTelegramMessage", () => {
  it("marks the chat unusable only when the recipient is unreachable", async () => {
    m.sendText.mockRejectedValue(fail("recipient_unreachable"));
    await expect(send()).rejects.toMatchObject({ kind: "recipient_unreachable" });
    expect(m.chat.updateMany).toHaveBeenCalledWith({ where: { id: "c1" }, data: { canPost: false } });
  });

  it.each(["invalid_request", "invalid_credentials", "rate_limited", "delivery_unknown"] as const)("keeps the chat on %s", async (kind) => {
    m.sendText.mockRejectedValue(fail(kind));
    await expect(send()).rejects.toMatchObject({ kind });
    expect(m.chat.updateMany).not.toHaveBeenCalled();
  });

  it("follows a chat migration: stores the new id and resends once", async () => {
    m.sendText.mockRejectedValueOnce(fail("chat_migrated", -100500n)).mockResolvedValueOnce("9");
    expect(await send()).toBe("9");
    expect(m.chat.updateMany).toHaveBeenCalledWith({ where: { botId: 1n, chatId: -500n }, data: { chatId: -100500n, type: "SUPERGROUP" } });
    expect(m.sendText).toHaveBeenLastCalledWith("official-token", -100500n, "Hi");
  });

  it("merges into an already known supergroup instead of colliding", async () => {
    m.chat.findUnique.mockResolvedValue({ id: "c-new" });
    m.sendText.mockRejectedValueOnce(fail("chat_migrated", -100500n)).mockResolvedValueOnce("9");
    await send();
    expect(m.chat.deleteMany).toHaveBeenCalledWith({ where: { botId: 1n, chatId: -500n } });
    expect(m.chat.updateMany).not.toHaveBeenCalled();
  });

  it("truncates to Telegram's message limit", async () => {
    await sendTelegramMessage(official as never, chat, "x".repeat(5000));
    expect(m.sendText.mock.calls[0][2]).toHaveLength(4096);
  });
});
