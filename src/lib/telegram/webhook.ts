import type { Chat, ChatMember, Update, User } from "grammy/types";
import type { TelegramChatType } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma/prisma";
import { appUrl, type Bot } from "./bots";
import { telegram } from "./client";
import { consumeLinkToken } from "./link";
import { migrateChat } from "./send";

const CHAT_TYPES: Record<Chat["type"], TelegramChatType> = { private: "PRIVATE", group: "GROUP", supergroup: "SUPERGROUP", channel: "CHANNEL" };

/** Whether the bot may post in a group/channel with this membership. Channels need the admin "post messages" right. */
export function canPostWith(type: Chat["type"], member: ChatMember) {
  switch (member.status) {
    case "administrator":
      return type !== "channel" || member.can_post_messages === true;
    case "member":
      return type !== "channel";
    case "restricted":
      return member.can_send_messages;
    default:
      return false;
  }
}

const reply = (bot: Bot, chatId: number, text: string) =>
  telegram.sendText(bot.token, chatId, text).catch((error) => console.warn("Telegram reply failed:", error instanceof Error ? error.message : error));

const savePrivateChat = (bot: Bot, chat: Chat, userId: string) =>
  prisma.telegramChat.upsert({
    where: { botId_chatId: { botId: bot.telegramId, chatId: BigInt(chat.id) } },
    create: { botId: bot.telegramId, chatId: BigInt(chat.id), type: "PRIVATE", userId, canPost: true },
    update: { userId, canPost: true },
  });

async function handleStart(bot: Bot, chat: Chat, from: User, code: string | undefined) {
  // Bot API user id, not an OIDC `sub`; Telegram login maps its `id` claim to this (src/lib/auth/telegram-login.ts).
  const telegramId = BigInt(from.id);
  if (!code) {
    const account = await prisma.telegramAccount.findUnique({ where: { telegramId } });
    if (!account) return reply(bot, chat.id, `To receive updates, open ${appUrl()}/profile?tab=socials and press "Connect Telegram".`);
    await savePrivateChat(bot, chat, account.userId);
    return reply(bot, chat.id, "You're connected to Ventry and will receive updates here. Send /stop to pause them.");
  }

  const userId = await consumeLinkToken(code, bot.key);
  if (!userId) return reply(bot, chat.id, 'This link has expired or was already used. Open your Ventry profile and press "Connect Telegram" again.');
  const owner = await prisma.telegramAccount.findUnique({ where: { telegramId }, select: { userId: true } });
  if (owner && owner.userId !== userId) {
    return reply(bot, chat.id, "This Telegram account is already connected to another Ventry account. Disconnect it there first.");
  }
  // An organization bot's owner can read and redeem its codes, so they open a chat but never prove an identity for sign-in.
  if (bot.organizationId) {
    await savePrivateChat(bot, chat, userId);
    return reply(bot, chat.id, "You'll receive this organizer's event updates here. Send /stop to pause them.");
  }
  const profile = { telegramId, username: from.username ?? null, firstName: from.first_name ?? null };
  await prisma.$transaction([
    prisma.telegramAccount.upsert({ where: { userId }, create: { userId, ...profile }, update: profile }),
    // A user switching Telegram accounts must not keep receiving messages in the old account's chats.
    prisma.telegramChat.deleteMany({ where: { userId, type: "PRIVATE", chatId: { not: telegramId } } }),
    // ...nor keep signing in with it.
    prisma.account.deleteMany({ where: { userId, providerId: "telegram", accountId: { not: String(telegramId) } } }),
  ]);
  await savePrivateChat(bot, chat, userId);
  return reply(bot, chat.id, "Your Telegram is now connected to Ventry. You'll receive event updates here. Send /stop to pause them.");
}

/** Applies one update (webhook or polling). Telegram ids fit in a double, so JSON numbers are safe to convert. */
export async function handleUpdate(bot: Bot, update: Update) {
  const message = update.message;
  // Group upgraded to supergroup: the old group reports the new id, the new supergroup the old one.
  if (message?.migrate_to_chat_id) return migrateChat(bot.telegramId, BigInt(message.chat.id), BigInt(message.migrate_to_chat_id));
  if (message?.migrate_from_chat_id) return migrateChat(bot.telegramId, BigInt(message.migrate_from_chat_id), BigInt(message.chat.id));

  if (message?.chat.type === "private" && message.from && message.text) {
    const start = /^\/start(?:\s+([\w-]{1,64}))?\s*$/.exec(message.text);
    if (start) return handleStart(bot, message.chat, message.from, start[1]);
    if (/^\/stop\s*$/.test(message.text)) {
      await prisma.telegramChat.updateMany({ where: { botId: bot.telegramId, chatId: BigInt(message.chat.id) }, data: { canPost: false } });
      return reply(bot, message.chat.id, "Updates paused. Send /start to resume.");
    }
    return;
  }

  const member = update.my_chat_member;
  if (!member) return;
  const key = { botId: bot.telegramId, chatId: BigInt(member.chat.id) };
  if (member.chat.type === "private") {
    // Blocking the bot arrives as "kicked"; unblocking needs a new /start.
    if (member.new_chat_member.status === "kicked") await prisma.telegramChat.updateMany({ where: key, data: { canPost: false } });
    return;
  }
  if (member.new_chat_member.status === "left" || member.new_chat_member.status === "kicked") {
    await prisma.telegramChat.deleteMany({ where: key });
    return;
  }
  const adder = await prisma.telegramAccount.findUnique({ where: { telegramId: BigInt(member.from.id) }, select: { userId: true } });
  const data = { type: CHAT_TYPES[member.chat.type], title: member.chat.title ?? null, canPost: canPostWith(member.chat.type, member.new_chat_member) };
  await prisma.telegramChat.upsert({
    where: { botId_chatId: key },
    create: { ...key, ...data, userId: adder?.userId ?? null },
    // Owner is whoever added the bot. A later rights change by another group admin must not take the chat over (#172.6).
    update: { ...data, ...(adder && ["left", "kicked"].includes(member.old_chat_member.status) && { userId: adder.userId }) },
  });
}
