import { prisma } from "@/lib/prisma/prisma";
import { publishNotificationEvent } from "@/lib/notifications-live";
import { sendTelegramToUser } from "@/lib/telegram/send";
import type { NotificationType } from "@/generated/prisma";

/** Mirrors an event update to the user's Telegram chat (organization bot preferred). No-op when not connected. */
export async function notifyTelegram(userId: string, title: string, body?: string, link?: string) {
  const eventId = link?.match(/^\/events\/(\d+)/)?.[1];
  const event = eventId ? await prisma.event.findUnique({ where: { id: Number(eventId) }, select: { organizationId: true } }) : null;
  const url = link && process.env.BETTER_AUTH_URL ? `${process.env.BETTER_AUTH_URL}${link}` : undefined;
  return sendTelegramToUser(userId, [title, body, url].filter(Boolean).join("\n\n"), event?.organizationId);
}

export async function createNotification(
  userId: string,
  type: NotificationType,
  title: string,
  body?: string,
  link?: string,
  { telegram = type === "EVENT" }: { telegram?: boolean } = {},
) {
  const notification = await prisma.notification.create({
    data: { userId, type, title, body: body ?? null, link: link ?? null },
  });
  await publishNotificationEvent(userId);
  // ponytail: fire-and-forget, no retry; a failed or lost Telegram copy is fine since the in-app notification exists. Move to the outbox if it must be guaranteed.
  if (telegram) void notifyTelegram(userId, title, body ?? undefined, link).catch((error) => console.warn("Telegram notification failed:", error));
  return notification;
}
