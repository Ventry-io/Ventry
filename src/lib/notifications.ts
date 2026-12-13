import { prisma } from "@/lib/prisma/prisma";
import { publishNotificationEvent } from "@/lib/notifications-live";
import { type Channel, eventChannels, eventIdFromLink } from "@/lib/notification-preferences";
import { sendTelegramToUser } from "@/lib/telegram/send";
import type { NotificationType } from "@/generated/prisma";

/** Sends an event update to the user's Telegram chat (organization bot preferred). No-op when not connected. */
export async function notifyTelegram(userId: string, title: string, body?: string, link?: string) {
  const eventId = eventIdFromLink(link);
  const event = eventId ? await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } }) : null;
  const url = link && process.env.BETTER_AUTH_URL ? `${process.env.BETTER_AUTH_URL}${link}` : undefined;
  return sendTelegramToUser(userId, [title, body, url].filter(Boolean).join("\n\n"), event?.organizationId);
}

/**
 * In-app notification. EVENT notices also go to Telegram and follow the user's channel settings and
 * event mute (see allowedChannels). Pass `channels` when the caller already resolved them (campaigns).
 * Returns null when the user disabled in-app notices for it.
 */
export async function createNotification(
  userId: string,
  type: NotificationType,
  title: string,
  body?: string,
  link?: string,
  { channels }: { channels?: Channel[] } = {},
) {
  const targets = channels ?? (type === "EVENT" ? await eventChannels(userId, eventIdFromLink(link)) : ["IN_APP"]);
  // ponytail: fire-and-forget, no retry; a lost Telegram copy is acceptable for automatic updates. Move to the outbox if it must be guaranteed.
  if (targets.includes("TELEGRAM")) {
    void notifyTelegram(userId, title, body, link).catch((error) => console.warn("Telegram notification failed:", error));
  }
  if (!targets.includes("IN_APP")) return null;
  const notification = await prisma.notification.create({
    data: { userId, type, title, body: body ?? null, link: link ?? null },
  });
  await publishNotificationEvent(userId);
  return notification;
}
