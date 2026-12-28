import { prisma } from "@/lib/prisma/prisma";

export type Channel = "EMAIL" | "IN_APP" | "TELEGRAM";
export const ALL_CHANNELS: Channel[] = ["IN_APP", "TELEGRAM", "EMAIL"];
/** Push is a copy on registered devices. It is no campaign channel, because nobody can tell whether it arrived. */
export type NoticeChannel = Channel | "PUSH";
export type ChannelPrefs = { notifyEmail: boolean; notifyTelegram: boolean; notifyInApp: boolean; notifyPush?: boolean };

const PREF: Record<NoticeChannel, keyof ChannelPrefs> = { EMAIL: "notifyEmail", TELEGRAM: "notifyTelegram", IN_APP: "notifyInApp", PUSH: "notifyPush" };

/**
 * Channels an event message may use for one recipient.
 * - Optional (marketing): stopped by the marketing opt-out or a muted event; otherwise only enabled channels.
 * - Operational: a muted event keeps only in-app. When nothing is left, it still lands in-app so an
 *   operational notice is never lost.
 * Account mails (login, password, payment) never go through this.
 */
export function allowedChannels<C extends NoticeChannel>(
  requested: readonly C[],
  prefs: ChannelPrefs,
  { marketing, muted, marketingOptOut = false }: { marketing: boolean; muted: boolean; marketingOptOut?: boolean },
): (C | "IN_APP")[] {
  if (marketing && (muted || marketingOptOut)) return [];
  const allowed: (C | "IN_APP")[] = requested.filter((channel) => prefs[PREF[channel]] && (!muted || channel === "IN_APP"));
  // The user may have no device for push, so push alone does not count as delivered.
  return marketing || allowed.some((channel) => channel !== "PUSH") ? allowed : [...allowed, "IN_APP"];
}

/** Channels for an automatic operational event update (registration, support ticket, room). */
export async function eventChannels(userId: string, eventId: number | null): Promise<NoticeChannel[]> {
  const [user, registration] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { notifyEmail: true, notifyTelegram: true, notifyInApp: true, notifyPush: true } }),
    eventId === null
      ? null
      : prisma.registration.findFirst({ where: { userId, eventId }, select: { notificationsMuted: true } }),
  ]);
  if (!user) return [];
  return allowedChannels([...ALL_CHANNELS, "PUSH"], user, { marketing: false, muted: registration?.notificationsMuted ?? false });
}

export const allowsEventEmail = async (userId: string, eventId: number) => (await eventChannels(userId, eventId)).includes("EMAIL");

export { eventIdFromLink } from "@/lib/events/event-link";
