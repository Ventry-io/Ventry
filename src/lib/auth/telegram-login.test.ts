// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique, createAccounts, createChats } = vi.hoisted(() => ({ findUnique: vi.fn(), createAccounts: vi.fn(), createChats: vi.fn() }));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { telegramAccount: { findUnique, createMany: createAccounts }, telegramChat: { createMany: createChats } },
}));
import { onTelegramAccountCreated, provesPlaceholderReplacement, telegramLoginPlugins, telegramUserInfo } from "./telegram-login";

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("telegramUserInfo", () => {
  it("signs in the user who proved this Telegram id via the bot, keyed by the Bot API id", async () => {
    findUnique.mockResolvedValue({ user: { email: "fox@example.com" } });
    const info = await telegramUserInfo({ idToken: jwt({ sub: "oidc-sub", id: 1001, name: "Fox", picture: "https://t.me/i/fox.jpg" }) });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { telegramId: 1001n } }));
    expect(info).toEqual({ id: "1001", sub: "oidc-sub", name: "Fox", image: "https://t.me/i/fox.jpg", email: "fox@example.com", emailVerified: true });
  });

  it("signs up unknown Telegram users with an unverified placeholder email", async () => {
    findUnique.mockResolvedValue(null);
    expect(await telegramUserInfo({ idToken: jwt({ sub: "s", id: 7, preferred_username: "fox" }) })).toMatchObject({
      id: "7", name: "fox", email: "tg-7@telegram.invalid", emailVerified: false,
    });
  });

  it("rejects missing ID tokens and malformed id claims without a lookup", async () => {
    expect(await telegramUserInfo({})).toBeNull();
    expect(await telegramUserInfo({ idToken: jwt({ sub: "s" }) })).toBeNull();
    expect(await telegramUserInfo({ idToken: jwt({ sub: "s", id: "1 OR 1" }) })).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe("onTelegramAccountCreated", () => {
  const account = { userId: "u1", accountId: "1001", idToken: jwt({ sub: "s", id: 1001, preferred_username: "fox", given_name: "Fox" }) };

  it("records the Telegram identity and the private chat the login bot may write to", async () => {
    vi.stubEnv("TELEGRAM_LOGIN_CLIENT_ID", "42");
    findUnique.mockResolvedValue({ userId: "u1" });
    await onTelegramAccountCreated(account);
    expect(createAccounts).toHaveBeenCalledWith({
      data: [{ userId: "u1", telegramId: 1001n, username: "fox", firstName: "Fox" }], skipDuplicates: true,
    });
    expect(createChats).toHaveBeenCalledWith({
      data: [{ botId: 42n, chatId: 1001n, type: "PRIVATE", userId: "u1", canPost: true }], skipDuplicates: true,
    });
  });

  it("adds no chat when this Telegram id belongs to someone else", async () => {
    vi.stubEnv("TELEGRAM_LOGIN_CLIENT_ID", "42");
    findUnique.mockResolvedValue({ userId: "other" });
    await onTelegramAccountCreated(account);
    expect(createChats).not.toHaveBeenCalled();
  });
});

describe("telegramLoginPlugins", () => {
  it("stays off until client id and secret are both set", () => {
    vi.stubEnv("TELEGRAM_LOGIN_CLIENT_ID", "123");
    vi.stubEnv("TELEGRAM_LOGIN_CLIENT_SECRET", "");
    expect(telegramLoginPlugins()).toHaveLength(0);
    vi.stubEnv("TELEGRAM_LOGIN_CLIENT_SECRET", "secret");
    expect(telegramLoginPlugins()).toHaveLength(1);
  });
});

describe("provesPlaceholderReplacement", () => {
  const token = (payload: object) => jwt({ email: "tg-7@telegram.invalid", updateTo: "fox@example.com", ...payload });

  it("accepts a clicked change-email link that replaces a Telegram placeholder", () => {
    expect(provesPlaceholderReplacement({ email: "fox@example.com" }, token({ requestType: "change-email-verification" }))).toBe(true);
  });

  it("rejects the legacy flow, real old addresses and mismatched targets", () => {
    expect(provesPlaceholderReplacement({ email: "fox@example.com" }, token({}))).toBe(false);
    expect(provesPlaceholderReplacement({ email: "fox@example.com" }, token({ requestType: "change-email-verification", email: "old@example.com" }))).toBe(false);
    expect(provesPlaceholderReplacement({ email: "eve@example.com" }, token({ requestType: "change-email-verification" }))).toBe(false);
    expect(provesPlaceholderReplacement({ email: "fox@example.com" }, undefined)).toBe(false);
  });
});
