import { prisma } from "@/lib/prisma/prisma";

export type Channel = "EMAIL" | "IN_APP" | "TELEGRAM";
export const ALL_CHANNELS: Channel[] = ["IN_APP", "TELEGRAM", "EMAIL"];
export type ChannelPrefs = { notifyEmail: boolean; notifyTelegram: boolean; notifyInApp: boolean };

const PREF: Record<Channel, keyof ChannelPrefs> = { EMAIL: "notifyEmail", TELEGRAM: "notifyTelegram", IN_APP: "notifyInApp" };

/**
 * Channels an event message may use for one recipient.
 * - Optional (marketing): stopped by the marketing opt-out or a muted event; otherwise only enabled channels.
 * - Operational: a muted event keeps only in-app. When nothing is left, it still lands in-app so an
 *   operational notice is never lost.
 * Account mails (login, password, payment) never go through this.
 */
export function allowedChannels(
  requested: readonly Channel[],
  prefs: ChannelPrefs,
  { marketing, muted, marketingOptOut = false }: { marketing: boolean; muted: boolean; marketingOptOut?: boolean },
): Channel[] {
  if (marketing && (muted || marketingOptOut)) return [];
  const allowed = requested.filter((channel) => prefs[PREF[channel]] && (!muted || channel === "IN_APP"));
  return allowed.length || marketing ? allowed : ["IN_APP"];
}

/** Channels for an automatic operational event update (registration, support ticket, room). */
export async function eventChannels(userId: string, eventId: number | null): Promise<Channel[]> {
  const [user, registration] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { notifyEmail: true, notifyTelegram: true, notifyInApp: true } }),
    eventId === null
      ? null
      : prisma.registration.findFirst({ where: { userId, eventId }, select: { notificationsMuted: true } }),
  ]);
  if (!user) return [];
  return allowedChannels(ALL_CHANNELS, user, { marketing: false, muted: registration?.notificationsMuted ?? false });
}

export const allowsEventEmail = async (userId: string, eventId: number) => (await eventChannels(userId, eventId)).includes("EMAIL");

/** Event id of an app link such as /events/12/room. */
export const eventIdFromLink = (link?: string) => {
  const id = link?.match(/^\/events\/(\d+)/)?.[1];
  return id ? Number(id) : null;
};
