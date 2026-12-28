import type { Prisma } from "@/generated/prisma";
import { dayLabel, timeLabel } from "@/lib/events/schedule";
import { eventChannels } from "@/lib/notification-preferences";
import { createNotification } from "@/lib/notifications";
import { prisma } from "@/lib/prisma/prisma";
import { normalizeVenueMap, venuePlaces } from "@/types/schemas/event/venue-map";
import type { CompanionSession } from "./contract";
import { clockIn, programSessions, REMOVED, sessionState } from "./program";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const BATCH = 200;
export const REMIND_MINUTES = 15;

const link = (eventId: number, screen: string) => `/companion#/${eventId}/${screen}`;
const when = ({ start, end }: { start: string; end: string }) => `${dayLabel(start.slice(0, 10))}, ${timeLabel({ start, end, day: start.slice(0, 10) })}`;
/** Session times have no time zone. Over everywhere on earth is over at the venue. */
const isOver = (time: string, now: Date) => Date.parse(`${time}Z`) < now.getTime() - 14 * 60 * MINUTE;

function changeMessage(title: string, before: string, session: CompanionSession | undefined) {
  if (!session) return { title: `Off the program: ${title}`, body: "The organizer removed this session." };
  const [start, end, place] = before === REMOVED ? [] : JSON.parse(before) as string[];
  const moved = place !== session.place;
  const rescheduled = start !== session.start || end !== session.end;
  return {
    title: `${moved && rescheduled ? "New time and place" : moved ? "New place" : "New time"}: ${session.title}`,
    body: [when(session), session.place].filter(Boolean).join(", "),
  };
}

export async function sendSessionReminder(userId: string, eventId: number, session: CompanionSession) {
  const channels = (await eventChannels(userId, eventId)).filter(channel => channel === "PUSH" || channel === "IN_APP");
  return createNotification(userId, "EVENT", `Soon: ${session.title}`, [when(session), session.place].filter(Boolean).join(", "), link(eventId, "schedule"), { channels });
}

export const sendPaymentReminder = (userId: string, eventId: number, eventName: string) =>
  createNotification(userId, "EVENT", `Payment due soon: ${eventName}`, "Your registration expires within 24 hours. Open the event to pay.", `/events/${eventId}`);

/** One failed recipient must not stop the others. */
async function notify(send: () => Promise<unknown>) {
  try {
    await send();
    return 1;
  } catch (error) {
    console.error("Companion notification failed:", error instanceof Error ? error.message : "unknown error");
    return 0;
  }
}

/** Tells attendees that a saved session moved. Quick edits in a row lead to one alert, about the latest state. */
async function alertChanges(event: { id: number }, sessions: Map<string, CompanionSession>, now: Date) {
  let sent = 0;
  const known = await prisma.savedSession.groupBy({ by: ["sessionKey", "alerted"], where: { eventId: event.id } });
  for (const { sessionKey, alerted } of known) {
    const session = sessions.get(sessionKey);
    const state = sessionState(session);
    if (state === alerted) continue;
    const isPast = alerted !== REMOVED && isOver((JSON.parse(alerted) as string[])[0], now) && (!session || isOver(session.start, now));
    if (isPast) {
      await prisma.savedSession.updateMany({ where: { eventId: event.id, sessionKey, alerted }, data: { alerted: state } });
      continue;
    }
    for (;;) {
      const rows = await prisma.savedSession.findMany({
        where: { eventId: event.id, sessionKey, alerted, user: { registrations: { some: { eventId: event.id, status: { not: "CANCELLED" } } } } },
        select: { id: true, userId: true, title: true }, take: BATCH,
      });
      for (const row of rows) {
        // Claimed before sending, so several server instances never send the same alert.
        const { count } = await prisma.savedSession.updateMany({ where: { id: row.id, alerted }, data: { alerted: state } });
        if (!count) continue;
        const message = changeMessage(row.title, alerted, session);
        sent += await notify(() => createNotification(row.userId, "EVENT", message.title, message.body, link(event.id, "schedule")));
      }
      if (rows.length < BATCH) break;
    }
  }
  return sent;
}

/** Reminds attendees with push messages shortly before a saved session, by the clock of their phone. */
async function remindSessions(event: { id: number }, sessions: Map<string, CompanionSession>, now: Date) {
  let sent = 0;
  const zones = await prisma.pushSubscription.findMany({
    where: { user: { notifySessionReminders: true, savedSessions: { some: { eventId: event.id } } } }, distinct: ["timeZone"], select: { timeZone: true },
  });
  for (const { timeZone } of zones) {
    const clock = clockIn(timeZone, now);
    const soon = clock && clockIn(timeZone, new Date(now.getTime() + REMIND_MINUTES * MINUTE));
    if (!soon) continue;
    for (const session of sessions.values()) {
      if (session.start <= clock || session.start > soon) continue;
      const due = {
        eventId: event.id, sessionKey: session.key, OR: [{ remindedFor: null }, { remindedFor: { not: session.start } }],
      } satisfies Prisma.SavedSessionWhereInput;
      const rows = await prisma.savedSession.findMany({
        where: { ...due, user: {
          notifySessionReminders: true, pushSubscriptions: { some: { timeZone } },
          registrations: { some: { eventId: event.id, status: { not: "CANCELLED" }, notificationsMuted: false } },
        } },
        select: { id: true, userId: true },
      });
      for (const row of rows) {
        const { count } = await prisma.savedSession.updateMany({ where: { id: row.id, ...due }, data: { remindedFor: session.start } });
        if (!count) continue;
        sent += await notify(() => sendSessionReminder(row.userId, event.id, session));
      }
    }
  }
  return sent;
}

/** Once per registration, in the last day before an unpaid registration expires. */
async function remindDeadlines(now: Date) {
  let sent = 0;
  const due = {
    deadlineRemindedAt: null, status: { in: ["PENDING", "APPROVED"] }, expiresAt: { gt: now, lte: new Date(now.getTime() + DAY) },
    payments: { none: { paymentStatus: "COMPLETED" } }, event: { status: "PUBLISHED" },
  } satisfies Prisma.RegistrationWhereInput;
  const rows = await prisma.registration.findMany({ where: due, select: { id: true, userId: true, eventId: true, event: { select: { name: true } } }, take: BATCH });
  for (const row of rows) {
    const { count } = await prisma.registration.updateMany({ where: { id: row.id, ...due }, data: { deadlineRemindedAt: now } });
    if (!count) continue;
    sent += await notify(() => sendPaymentReminder(row.userId, row.eventId, row.event.name));
  }
  return sent;
}

/** Runs with every tick of the dispatcher. Returns how many notifications it created. */
export async function runCompanionWatch(now = new Date()) {
  let sent = await remindDeadlines(now);
  const events = await prisma.event.findMany({
    where: { savedSessions: { some: {} }, endDate: { gte: new Date(now.getTime() - DAY) }, OR: [{ status: "PUBLISHED" }, { status: "DRAFT", publishAt: { lte: now } }] },
    select: { id: true, startDate: true, schedule: true, venueMap: true },
  });
  for (const event of events) {
    const sessions = new Map(programSessions(event.schedule, venuePlaces(normalizeVenueMap(event.venueMap))).filter(({ savable }) => savable).map(session => [session.key, session]));
    sent += await alertChanges(event, sessions, now);
    if (event.startDate.getTime() - DAY <= now.getTime()) sent += await remindSessions(event, sessions, now);
  }
  return sent;
}
