// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  account: { findUnique: vi.fn(), upsert: vi.fn() },
  chat: { upsert: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  authAccount: { deleteMany: vi.fn() },
  consume: vi.fn(),
  call: vi.fn(),
  migrate: vi.fn(),
}));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { telegramAccount: m.account, telegramChat: m.chat, account: m.authAccount, $transaction: (ops: unknown[]) => Promise.all(ops) },
}));
vi.mock("./link", () => ({ consumeLinkToken: m.consume }));
vi.mock("./client", () => ({ telegram: { sendText: m.call } }));
vi.mock("./send", () => ({ migrateChat: m.migrate }));
import type { ChatMember, Update } from "grammy/types";
import type { Bot } from "./bots";
import { canPostWith, handleUpdate } from "./webhook";

const bot: Bot = { key: "official", telegramId: 42n, username: "VentryBot", token: "t", webhookSecret: "s", organizationId: null };
const from = { id: 1001, username: "fox", first_name: "Fox" };
const dm = (text: string) => ({ update_id: 1, message: { text, chat: { id: 1001, type: "private" }, from } }) as unknown as Update;
const lastReply = () => m.call.mock.calls.at(-1)?.[2] as string;

beforeEach(() => {
  vi.clearAllMocks();
  m.call.mockResolvedValue({});
  m.account.findUnique.mockResolvedValue(null);
});

describe("handleUpdate /start", () => {
  it("links the Telegram account and its private chat with a valid code", async () => {
    m.consume.mockResolvedValue("user-1");
    await handleUpdate(bot, dm("/start abc_DEF-1"));
    expect(m.consume).toHaveBeenCalledWith("abc_DEF-1", "official");
    expect(m.account.upsert).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      create: { userId: "user-1", telegramId: 1001n, username: "fox", firstName: "Fox" },
      update: { telegramId: 1001n, username: "fox", firstName: "Fox" },
    });
    expect(m.chat.deleteMany).toHaveBeenCalledWith({ where: { userId: "user-1", type: "PRIVATE", chatId: { not: 1001n } } });
    expect(m.authAccount.deleteMany).toHaveBeenCalledWith({ where: { userId: "user-1", providerId: "telegram", accountId: { not: "1001" } } });
    expect(m.chat.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { botId_chatId: { botId: 42n, chatId: 1001n } },
      create: expect.objectContaining({ type: "PRIVATE", userId: "user-1", canPost: true }),
    }));
    expect(lastReply()).toMatch(/now connected/);
  });

  it("only opens a chat for a code redeemed on an organization bot, whose owner could have read it", async () => {
    m.consume.mockResolvedValue("user-1");
    await handleUpdate({ ...bot, key: "bot-1", telegramId: 77n, organizationId: "org-1" }, dm("/start code"));
    expect(m.consume).toHaveBeenCalledWith("code", "bot-1");
    expect(m.account.upsert).not.toHaveBeenCalled();
    expect(m.authAccount.deleteMany).not.toHaveBeenCalled();
    expect(m.chat.deleteMany).not.toHaveBeenCalled();
    expect(m.chat.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { botId_chatId: { botId: 77n, chatId: 1001n } },
      create: expect.objectContaining({ type: "PRIVATE", userId: "user-1", canPost: true }),
    }));
    expect(lastReply()).toMatch(/this organizer's event updates/);
  });

  it("refuses a Telegram account that belongs to another user", async () => {
    m.consume.mockResolvedValue("user-1");
    m.account.findUnique.mockResolvedValue({ userId: "user-2" });
    await handleUpdate(bot, dm("/start code"));
    expect(m.account.upsert).not.toHaveBeenCalled();
    expect(m.chat.upsert).not.toHaveBeenCalled();
    expect(lastReply()).toMatch(/another Ventry account/);
  });

  it("rejects expired or reused codes", async () => {
    m.consume.mockResolvedValue(null);
    await handleUpdate(bot, dm("/start code"));
    expect(m.account.upsert).not.toHaveBeenCalled();
    expect(lastReply()).toMatch(/expired/);
  });

  it("registers the chat of an already linked account on plain /start (e.g. an organization bot)", async () => {
    m.account.findUnique.mockResolvedValue({ userId: "user-1" });
    await handleUpdate(bot, dm("/start"));
    expect(m.consume).not.toHaveBeenCalled();
    expect(m.chat.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { userId: "user-1", canPost: true } }));
  });

  it("does not link anything for unknown users on plain /start", async () => {
    await handleUpdate(bot, dm("/start"));
    expect(m.chat.upsert).not.toHaveBeenCalled();
    expect(lastReply()).toMatch(/Connect Telegram/);
  });

  it("pauses on /stop", async () => {
    await handleUpdate(bot, dm("/stop"));
    expect(m.chat.updateMany).toHaveBeenCalledWith({ where: { botId: 42n, chatId: 1001n }, data: { canPost: false } });
  });
});

describe("handleUpdate my_chat_member", () => {
  const member = (type: "group" | "channel" | "private", status: string, rights = {}, oldStatus = "left") =>
    ({ update_id: 2, my_chat_member: { chat: { id: -100123, type, title: "Con News" }, from, old_chat_member: { status: oldStatus }, new_chat_member: { status, ...rights } } }) as unknown as Update;

  it("stores a channel the bot was made admin of, owned by the linked adder", async () => {
    m.account.findUnique.mockResolvedValue({ userId: "user-1" });
    await handleUpdate(bot, member("channel", "administrator", { can_post_messages: true }));
    expect(m.chat.upsert).toHaveBeenCalledWith({
      where: { botId_chatId: { botId: 42n, chatId: -100123n } },
      create: { botId: 42n, chatId: -100123n, type: "CHANNEL", title: "Con News", canPost: true, userId: "user-1" },
      update: { type: "CHANNEL", title: "Con News", canPost: true, userId: "user-1" },
    });
  });

  it("keeps the owner when another group admin only changes the bot's rights (#172.6)", async () => {
    m.account.findUnique.mockResolvedValue({ userId: "user-from-other-org" });
    await handleUpdate(bot, member("channel", "administrator", { can_post_messages: true }, "member"));
    expect(m.chat.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: { type: "CHANNEL", title: "Con News", canPost: true },
    }));
  });

  it("forgets groups the bot was removed from", async () => {
    await handleUpdate(bot, member("group", "left"));
    expect(m.chat.deleteMany).toHaveBeenCalledWith({ where: { botId: 42n, chatId: -100123n } });
    expect(m.chat.upsert).not.toHaveBeenCalled();
  });

  it("marks private chats as unreachable when the user blocks the bot", async () => {
    await handleUpdate(bot, member("private", "kicked"));
    expect(m.chat.updateMany).toHaveBeenCalledWith({ where: { botId: 42n, chatId: -100123n }, data: { canPost: false } });
  });

  it("follows group to supergroup migration from both service messages", async () => {
    await handleUpdate(bot, { update_id: 3, message: { chat: { id: -5, type: "group" }, migrate_to_chat_id: -1005 } } as unknown as Update);
    expect(m.migrate).toHaveBeenLastCalledWith(42n, -5n, -1005n);
    await handleUpdate(bot, { update_id: 4, message: { chat: { id: -1005, type: "supergroup" }, migrate_from_chat_id: -5 } } as unknown as Update);
    expect(m.migrate).toHaveBeenLastCalledWith(42n, -5n, -1005n);
  });
});

describe("canPostWith", () => {
  it.each([
    ["channel", { status: "administrator", can_post_messages: true }, true],
    ["channel", { status: "administrator", can_post_messages: false }, false],
    ["channel", { status: "member" }, false],
    ["group", { status: "member" }, true],
    ["group", { status: "administrator" }, true],
    ["supergroup", { status: "restricted", can_send_messages: false }, false],
    ["supergroup", { status: "restricted", can_send_messages: true }, true],
  ] as const)("%s %o -> %s", (type, rights, expected) => {
    expect(canPostWith(type, rights as unknown as ChatMember)).toBe(expected);
  });
});
