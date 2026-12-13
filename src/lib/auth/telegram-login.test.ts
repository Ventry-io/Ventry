// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { telegramAccount: { findUnique } } }));
import { telegramLoginPlugins, telegramUserInfo } from "./telegram-login";

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

beforeEach(() => findUnique.mockReset());
afterEach(() => vi.unstubAllEnvs());

describe("telegramUserInfo", () => {
  it("signs in the user who proved this Telegram id via the bot, keyed by the Bot API id", async () => {
    findUnique.mockResolvedValue({ user: { email: "fox@example.com" } });
    const info = await telegramUserInfo({ idToken: jwt({ sub: "oidc-sub", id: 1001, name: "Fox", picture: "https://t.me/i/fox.jpg" }) });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { telegramId: 1001n } }));
    expect(info).toEqual({ id: "1001", sub: "oidc-sub", name: "Fox", image: "https://t.me/i/fox.jpg", email: "fox@example.com", emailVerified: true });
  });

  it("returns null (no sign-up) for Telegram users not connected to Ventry", async () => {
    findUnique.mockResolvedValue(null);
    expect(await telegramUserInfo({ idToken: jwt({ sub: "s", id: 7 }) })).toBeNull();
  });

  it("rejects missing ID tokens and malformed id claims without a lookup", async () => {
    expect(await telegramUserInfo({})).toBeNull();
    expect(await telegramUserInfo({ idToken: jwt({ sub: "s" }) })).toBeNull();
    expect(await telegramUserInfo({ idToken: jwt({ sub: "s", id: "1 OR 1" }) })).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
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
