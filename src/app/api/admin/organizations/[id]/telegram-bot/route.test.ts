// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  auth: vi.fn(), getMe: vi.fn(), setWebhook: vi.fn(), deleteWebhook: vi.fn(), forget: vi.fn(),
  org: { findUnique: vi.fn() },
  bot: { findUnique: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  chat: { groupBy: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/auth/admin", () => ({ checkAdminAuth: m.auth }));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { adminOrganization: m.org, telegramBot: m.bot, telegramChat: m.chat, $transaction: (ops: unknown[]) => Promise.all(ops) },
}));
vi.mock("@/lib/telegram/client", () => ({
  telegram: { getMe: m.getMe, setWebhook: m.setWebhook, deleteWebhook: m.deleteWebhook },
  forgetToken: m.forget,
}));
import { decryptSecret, encryptSecret } from "@/lib/telegram/bots";
import { TelegramError } from "@/lib/telegram/errors";
import { DELETE, PUT } from "./route";

process.env.BETTER_AUTH_SECRET ??= "test-secret";
const token = "777000111:AAH-abcdefghijklmnopqrstuvwxyz_0123";
const put = (body: unknown) =>
  PUT(new NextRequest("https://local.dev/api/admin/organizations/org1/telegram-bot", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "org1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ authorized: true, adminId: "a1", user: { id: "u1", email: "a@b.c" } });
  m.chat.findMany.mockResolvedValue([]);
  m.org.findUnique.mockResolvedValue({ ownerId: "a1", members: [{ id: "m" }], telegramBot: null });
  m.bot.findUnique.mockResolvedValue(null);
  m.bot.upsert.mockImplementation(({ create }) => Promise.resolve(create));
  m.chat.groupBy.mockResolvedValue([]);
  m.getMe.mockResolvedValue({ id: 777000111, username: "ConBot", is_bot: true });
  m.setWebhook.mockResolvedValue(true);
  m.deleteWebhook.mockResolvedValue(true);
});

describe("PUT /api/admin/organizations/[id]/telegram-bot", () => {
  it("lets only the owner connect a bot", async () => {
    m.org.findUnique.mockResolvedValue({ ownerId: "other", members: [{ id: "m" }], telegramBot: null });
    expect((await put({ token })).status).toBe(403);
    expect(m.getMe).not.toHaveBeenCalled();
  });

  it("validates the token, registers the webhook and stores the token encrypted", async () => {
    const response = await put({ token });
    expect(response.status).toBe(200);
    expect((await response.json()).bot.username).toBe("ConBot");
    const [, url, secret] = m.setWebhook.mock.calls[0];
    const stored = m.bot.upsert.mock.calls[0][0].create;
    expect(url).toBe(`${process.env.BETTER_AUTH_URL || process.env.NEXTAUTH_URL || "https://local.dev:3443"}/api/webhooks/telegram/${stored.id}`);
    expect(secret).toBe(stored.webhookSecret);
    expect(stored.token).not.toBe(token);
    expect(decryptSecret(stored.token)).toBe(token);
    expect(stored.telegramId).toBe(777000111n);
  });

  it("rejects malformed tokens, tokens Telegram refuses and bots of other organizations", async () => {
    expect((await put({ token: "nope" })).status).toBe(400);
    m.getMe.mockRejectedValueOnce(new TelegramError("invalid_credentials", "getMe", "Unauthorized", 401));
    const rejected = await put({ token });
    expect(rejected.status).toBe(422);
    expect((await rejected.json()).error).toBe("Telegram rejected this bot token");
    m.getMe.mockRejectedValueOnce(new TelegramError("delivery_unknown", "getMe", "Network error or timeout"));
    expect((await put({ token })).status).toBe(502);
    m.bot.findUnique.mockResolvedValue({ organizationId: "org2" });
    expect((await put({ token })).status).toBe(409);
    expect(m.bot.upsert).not.toHaveBeenCalled();
  });
});

describe("bot token rotation and removal", () => {
  const oldToken = "777000111:AAH-old-token-abcdefghijklmnopqrstuvw";
  const stored = (telegramId: bigint, plain = oldToken) => ({ id: "bot1", telegramId, username: "ConBot", token: encryptSecret(plain), webhookSecret: "s" });

  it("same bot with a rotated token: forgets the old client but keeps the webhook and chats", async () => {
    m.org.findUnique.mockResolvedValue({ ownerId: "a1", members: [{ id: "m" }], telegramBot: stored(777000111n) });
    expect((await put({ token })).status).toBe(200);
    expect(m.forget).toHaveBeenCalledWith(oldToken);
    expect(m.deleteWebhook).not.toHaveBeenCalled();
    expect(m.chat.deleteMany).not.toHaveBeenCalled();
  });

  it("different bot: removes the old webhook and its chats", async () => {
    m.org.findUnique.mockResolvedValue({ ownerId: "a1", members: [{ id: "m" }], telegramBot: stored(555000111n, "555000111:AAH-other-token-abcdefghijklmnopqrst") });
    expect((await put({ token })).status).toBe(200);
    expect(m.deleteWebhook).toHaveBeenCalledWith("555000111:AAH-other-token-abcdefghijklmnopqrst");
    expect(m.chat.deleteMany).toHaveBeenCalledWith({ where: { botId: 555000111n } });
  });

  it("deleting the bot drops webhook, cached client, chats and the row", async () => {
    m.org.findUnique.mockResolvedValue({ ownerId: "a1", members: [{ id: "m" }], telegramBot: stored(777000111n) });
    const response = await DELETE(new NextRequest("https://local.dev/x", { method: "DELETE" }), { params: Promise.resolve({ id: "org1" }) });
    expect(response.status).toBe(200);
    expect(m.forget).toHaveBeenCalledWith(oldToken);
    expect(m.deleteWebhook).toHaveBeenCalledWith(oldToken);
    expect(m.bot.delete).toHaveBeenCalledWith({ where: { id: "bot1" } });
  });
});
