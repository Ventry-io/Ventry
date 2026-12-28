import { serverEnv } from "@/env/server";
import { prisma } from "@/lib/prisma/prisma";
import { publishNotificationEvent } from "@/lib/notifications-live";
import { eventChannels, eventIdFromLink, type NoticeChannel } from "@/lib/notification-preferences";
import { sendPush } from "@/lib/push/send";
import { sendTelegramToUser } from "@/lib/telegram/send";
import type { NotificationType } from "@/generated/prisma";

/** Sends an event update to the user's Telegram chat (organization bot preferred). No-op when not connected. */
export async function notifyTelegram(userId: string, title: string, body?: string, link?: string) {
  const eventId = eventIdFromLink(link);
  const event = eventId ? await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } }) : null;
  const url = link && serverEnv.BETTER_AUTH_URL ? `${serverEnv.BETTER_AUTH_URL}${link}` : undefined;
  return sendTelegramToUser(userId, [title, body, url].filter(Boolean).join("\n\n"), event?.organizationId);
}

/**
 * In-app notification. EVENT notices also go to Telegram and to devices with push, and follow the user's channel settings and
 * event mute (see allowedChannels). Pass `channels` when the caller already resolved them (campaigns).
 * Returns null when the user disabled in-app notices for it.
 */
export async function createNotification(
  userId: string,
  type: NotificationType,
  title: string,
  body?: string,
  link?: string,
  { channels }: { channels?: NoticeChannel[] } = {},
) {
  const targets = channels ?? (type === "EVENT" ? await eventChannels(userId, eventIdFromLink(link)) : ["IN_APP"]);
  // ponytail: fire-and-forget, no retry; a lost Telegram copy is acceptable for automatic updates. Move to the outbox if it must be guaranteed.
  if (targets.includes("TELEGRAM")) {
    void notifyTelegram(userId, title, body, link).catch((error) => console.warn("Telegram notification failed:", error));
  }
  if (targets.includes("PUSH")) {
    void sendPush(userId, { title, body, link }).catch((error) => console.warn("Push notification failed:", error));
  }
  if (!targets.includes("IN_APP")) return null;
  const notification = await prisma.notification.create({
    data: { userId, type, title, body: body ?? null, link: link ?? null },
  });
  await publishNotificationEvent(userId);
  return notification;
}

export const NOTIFICATION_RETENTION_DAYS = 180;
const PRUNE_BATCH = 5000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
let lastPrune = 0;

/**
 * Deletes notifications older than NOTIFICATION_RETENTION_DAYS in small batches (short locks, no
 * long-running transaction). Runs at most hourly per process; safe to run on several instances at once.
 */
export async function pruneNotifications(now = Date.now()) {
  if (now - lastPrune < PRUNE_EVERY_MS) return 0;
  lastPrune = now;
  const cutoff = new Date(now - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let total = 0;
  for (;;) {
    const deleted = await prisma.$executeRaw`
      DELETE FROM "Notification" WHERE id IN (
        SELECT id FROM "Notification" WHERE "createdAt" < ${cutoff} LIMIT ${PRUNE_BATCH}
      )`;
    total += deleted;
    if (deleted < PRUNE_BATCH) return total;
  }
}
