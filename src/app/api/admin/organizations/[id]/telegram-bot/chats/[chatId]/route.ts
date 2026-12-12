import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { botByTelegramId } from "@/lib/telegram/bots";
import { telegram } from "@/lib/telegram/client";
import { organizationAccess, organizationChatsWhere } from "@/lib/telegram/organization";

// DELETE /api/admin/organizations/[id]/telegram-bot/chats/[chatId] - the bot leaves the group/channel. Owner or the member who added it.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; chatId: string }> }) {
  const { id, chatId } = await params;
  const result = await organizationAccess(req, id);
  if (result.error) return result.error;
  const chat = await prisma.telegramChat.findFirst({ where: { AND: [{ id: chatId }, organizationChatsWhere(result.id, result.bot)] } });
  if (!chat) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!result.isOwner && chat.userId !== result.userId) {
    return NextResponse.json({ error: "Only the owner or the member who added the bot can remove it" }, { status: 403 });
  }
  const bot = await botByTelegramId(chat.botId);
  if (bot) await telegram.leaveChat(bot.token, chat.chatId).catch((error) => console.warn("Telegram leaveChat failed:", error));
  await prisma.telegramChat.deleteMany({ where: { id: chat.id } });
  return NextResponse.json({ ok: true });
}
