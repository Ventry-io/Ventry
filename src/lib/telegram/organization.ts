import { type NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { checkAdminAuth } from "@/lib/auth/admin";
import { prisma } from "@/lib/prisma/prisma";
import { officialBot } from "./bots";

/** Admin access to an organization's Telegram settings. Every member may view; the owner may change. */
export async function organizationAccess(req: NextRequest, id: string) {
  const auth = await checkAdminAuth(req.headers);
  if (!auth.authorized || !auth.adminId || !auth.user) return { error: NextResponse.json({ error: auth.error }, { status: 403 }) };
  const org = await prisma.adminOrganization.findUnique({
    where: { id },
    select: { ownerId: true, members: { where: { adminId: auth.adminId }, select: { id: true } }, telegramBot: true },
  });
  if (!org) return { error: NextResponse.json({ error: "Organization not found" }, { status: 404 }) };
  const isOwner = org.ownerId === auth.adminId;
  if (!isOwner && !org.members.length) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { id, isOwner, userId: auth.user.id, bot: org.telegramBot };
}

/**
 * Groups/channels the organization can post to: added by one of its members, through its own bot
 * or the official bot. Chats strangers added the (public) bot to never count.
 */
export function organizationChatsWhere(organizationId: string, bot: { telegramId: bigint } | null): Prisma.TelegramChatWhereInput {
  const botIds = [bot?.telegramId, officialBot()?.telegramId].filter((id): id is bigint => id !== undefined);
  return {
    type: { not: "PRIVATE" },
    botId: { in: botIds },
    user: { adminProfile: { organizationMemberships: { some: { organizationId } } } },
  };
}
