// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  session: vi.fn(), botFor: vi.fn(), token: vi.fn(),
  chat: { deleteMany: vi.fn(), findMany: vi.fn() },
  bots: { count: vi.fn() },
  account: { updateMany: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn() },
  authAccount: { deleteMany: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/auth/session", () => ({ getSession: m.session }));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { telegramChat: m.chat, telegramAccount: m.account, account: m.authAccount, telegramBot: m.bots, $transaction: (ops: unknown[]) => Promise.all(ops) },
}));
vi.mock("@/lib/telegram/bots", () => ({ botForOrganization: m.botFor, officialBot: () => ({ username: "VentryBot", telegramId: 42n }) }));
vi.mock("@/lib/telegram/link", () => ({ createLinkToken: m.token, LINK_TTL_MS: 600_000 }));
import { DELETE, GET, PATCH, POST } from "./route";

const req = (method: string, body?: unknown) =>
  new NextRequest(`https://local.dev/api/user/telegram`, { method, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ user: { id: "u1" } });
  m.token.mockResolvedValue("code123");
  m.authAccount.findMany.mockResolvedValue([{ providerId: "credential", password: "hash" }, { providerId: "telegram", password: null }]);
});

describe("/api/user/telegram", () => {
  describe("GET needsReconnect", () => {
    beforeEach(() => m.account.findUnique.mockResolvedValue({ username: "fox", firstName: "Fox", showOnProfile: false }));
    const needsReconnect = async () => (await (await GET()).json()).needsReconnect;

    it("is false with a chat on the current official bot", async () => {
      m.chat.findMany.mockResolvedValue([{ botId: 42n }]);
      expect(await needsReconnect()).toBe(false);
    });

    it("is false with a chat on an existing organization bot only", async () => {
      m.chat.findMany.mockResolvedValue([{ botId: 77n }]);
      m.bots.count.mockResolvedValue(1);
      expect(await needsReconnect()).toBe(false);
      expect(m.bots.count).toHaveBeenCalledWith({ where: { telegramId: { in: [77n] } } });
    });

    it("is true when all chats belong to a replaced bot", async () => {
      m.chat.findMany.mockResolvedValue([{ botId: 1n }]);
      m.bots.count.mockResolvedValue(0);
      expect(await needsReconnect()).toBe(true);
    });

    it("is false when Telegram is not connected", async () => {
      m.account.findUnique.mockResolvedValue(null);
      expect(await needsReconnect()).toBe(false);
      expect(m.chat.findMany).not.toHaveBeenCalled();
    });
  });

  it("requires a session", async () => {
    m.session.mockResolvedValue(null);
    expect((await POST(req("POST", {}))).status).toBe(401);
  });

  it("creates a deep link for the official bot", async () => {
    m.botFor.mockResolvedValue({ key: "official", username: "VentryBot", organizationId: null });
    const body = await (await POST(req("POST", {}))).json();
    expect(body.url).toBe("https://t.me/VentryBot?start=code123");
    expect(m.token).toHaveBeenCalledWith("u1", "official");
  });

  it("404s for an organization without its own bot instead of silently using the official one", async () => {
    m.botFor.mockResolvedValue({ username: "VentryBot", organizationId: null });
    expect((await POST(req("POST", { organizationId: "org1" }))).status).toBe(404);
    expect(m.token).not.toHaveBeenCalled();
  });

  it("updates the profile privacy setting", async () => {
    m.account.updateMany.mockResolvedValue({ count: 1 });
    expect((await PATCH(req("PATCH", { showOnProfile: true }))).status).toBe(200);
    expect(m.account.updateMany).toHaveBeenCalledWith({ where: { userId: "u1" }, data: { showOnProfile: true } });
    expect((await PATCH(req("PATCH", { showOnProfile: "yes" }))).status).toBe(400);
  });

  it("refuses to disconnect Telegram when it is the only way to sign in", async () => {
    m.authAccount.findMany.mockResolvedValue([{ providerId: "telegram", password: null }]);
    expect((await DELETE()).status).toBe(409);
    expect(m.account.deleteMany).not.toHaveBeenCalled();
    expect(m.authAccount.deleteMany).not.toHaveBeenCalled();
  });

  it("disconnects the account and its private chats", async () => {
    expect((await DELETE()).status).toBe(200);
    expect(m.chat.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1", type: "PRIVATE" } });
    expect(m.account.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
    expect(m.authAccount.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1", providerId: "telegram" } });
  });
});
