// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ access: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn(), byId: vi.fn(), leave: vi.fn() }));
vi.mock("@/lib/telegram/organization", () => ({ organizationAccess: m.access, organizationChatsWhere: () => ({ scoped: true }) }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { telegramChat: { findFirst: m.findFirst, deleteMany: m.deleteMany } } }));
vi.mock("@/lib/telegram/bots", () => ({ botByTelegramId: m.byId }));
vi.mock("@/lib/telegram/client", () => ({ telegram: { leaveChat: m.leave } }));
import { DELETE } from "./route";

const del = () =>
  DELETE(new NextRequest("https://local.dev/x", { method: "DELETE" }), { params: Promise.resolve({ id: "org1", chatId: "c1" }) });
const chat = { id: "c1", chatId: -100n, botId: 5n, userId: "adder" };

beforeEach(() => {
  vi.clearAllMocks();
  m.access.mockResolvedValue({ id: "org1", isOwner: false, userId: "adder", bot: null });
  m.findFirst.mockResolvedValue(chat);
  m.byId.mockResolvedValue({ token: "tok" });
  m.leave.mockResolvedValue(true);
});

describe("DELETE organization Telegram chat", () => {
  it("only finds chats of this organization", async () => {
    m.findFirst.mockResolvedValue(null);
    expect((await del()).status).toBe(404);
    expect(m.findFirst).toHaveBeenCalledWith({ where: { AND: [{ id: "c1" }, { scoped: true }] } });
  });
  it("lets the member who added the bot remove it, and the bot leaves the chat", async () => {
    expect((await del()).status).toBe(200);
    expect(m.leave).toHaveBeenCalledWith("tok", -100n);
    expect(m.deleteMany).toHaveBeenCalledWith({ where: { id: "c1" } });
  });
  it("forbids other non-owner members", async () => {
    m.access.mockResolvedValue({ id: "org1", isOwner: false, userId: "someone-else", bot: null });
    expect((await del()).status).toBe(403);
    expect(m.deleteMany).not.toHaveBeenCalled();
  });
});
