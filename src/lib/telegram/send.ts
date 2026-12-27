import { prisma } from "@/lib/prisma/prisma";
import { type Bot, botForOrganization, officialBot } from "./bots";
import { telegram } from "./client";
import { TelegramError } from "./errors";

const MAX_LENGTH = 4096;

/** Moves a stored chat to its supergroup id so persisted assignments never go stale. */
export async function migrateChat(botId: bigint, fromChatId: bigint, toChatId: bigint) {
  const target = await prisma.telegramChat.findUnique({ where: { botId_chatId: { botId, chatId: toChatId } }, select: { id: true } });
  if (target) {
    await prisma.telegramChat.deleteMany({ where: { botId, chatId: fromChatId } });
    return;
  }
  await prisma.telegramChat.updateMany({ where: { botId, chatId: fromChatId }, data: { chatId: toChatId, type: "SUPERGROUP" } });
}

/**
 * Sends plain text and returns Telegram's message id. Throws TelegramError.
 * Only `recipient_unreachable` marks the chat as unusable; a migrated chat is updated and the
 * message resent once, which cannot duplicate because the first request was rejected.
 */
export async function sendTelegramMessage(bot: Bot, chat: { id: string; chatId: bigint }, text: string) {
  const body = text.slice(0, MAX_LENGTH);
  try {
    return await telegram.sendText(bot.token, chat.chatId, body);
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error;
    if (error.kind === "recipient_unreachable") {
      await prisma.telegramChat.updateMany({ where: { id: chat.id }, data: { canPost: false } });
    }
    if (error.kind === "chat_migrated" && error.migrateToChatId !== undefined) {
      await migrateChat(bot.telegramId, chat.chatId, error.migrateToChatId);
      return telegram.sendText(bot.token, error.migrateToChatId, body);
    }
    throw error;
  }
}

/**
 * Direct message for the broadcast dispatcher. Prefers the organization's own bot when the user
 * started it, else the official bot. Returns the Telegram message id, or null when unreachable.
 */
export async function sendTelegramToUser(userId: string, text: string, organizationId?: string | null) {
  const bots = [await botForOrganization(organizationId), officialBot()].filter((bot): bot is Bot => bot !== null);
  const chats = await prisma.telegramChat.findMany({
    where: { userId, type: "PRIVATE", canPost: true, botId: { in: bots.map((bot) => bot.telegramId) } },
    select: { id: true, chatId: true, botId: true },
  });
  for (const bot of bots) {
    const chat = chats.find((candidate) => candidate.botId === bot.telegramId);
    if (chat) return sendTelegramMessage(bot, chat, text);
  }
  return null;
}
