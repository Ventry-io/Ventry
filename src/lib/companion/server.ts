import { type NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import { countRequests } from "@/lib/redis";
import { getCheckInEligibility, resolveTicketTier } from "@/lib/tickets/check-in";
import { formatTicketQrPayload } from "@/lib/tickets/qr";
import { qrTokenIfEligible } from "@/lib/tickets/qr-token";
import { hasIndoorMap, hasOutdoorMap, normalizeVenueMap, venuePlaces } from "@/types/schemas/event/venue-map";
import { type CompanionBundle, type CompanionEventList, COMPANION_VERSION } from "./contract";
import { programSessions } from "./program";
import { KEEP_AFTER_END_MS } from "./retention";

const MAX_REQUESTS = 120;
const headers = { "Cache-Control": "private, no-store" };
export const companionJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

/** The signed-in user, or the answer that ends the request. Every companion route starts with this. */
export async function companionSession(req: NextRequest) {
  const session = await getSession(req.headers);
  if (!session?.user) return { denied: companionJson({ error: "Unauthorized" }, 401) };
  // Without the counter, tickets must still load.
  const requests = await countRequests(`companion:${session.user.id}`).catch(() => 0);
  if (requests > MAX_REQUESTS) return { denied: companionJson({ error: "Too many requests. Try again in a minute." }, 429) };
  return { userId: session.user.id, sessionId: session.session.id };
}

/** Drafts stay hidden, but attendees must learn that an event was cancelled. */
const attendableEvent = (now: Date): Prisma.EventWhereInput => ({
  OR: [{ status: { in: ["PUBLISHED", "CANCELLED"] } }, { status: "DRAFT", publishAt: { lte: now } }],
});

const eventSelect = { id: true, name: true, startDate: true, endDate: true, status: true, location: { select: { name: true, city: true } } } satisfies Prisma.EventSelect;
const publicEvent = (event: Prisma.EventGetPayload<{ select: typeof eventSelect }>) => ({
  id: event.id, name: event.name, startDate: event.startDate.toISOString(), endDate: event.endDate.toISOString(),
  place: event.location ? [event.location.name, event.location.city].filter(Boolean).join(", ") : null,
  cancelled: event.status === "CANCELLED",
});

export async function loadCompanionEvents(userId: string, now = new Date()): Promise<CompanionEventList> {
  const events = await prisma.event.findMany({
    where: { AND: [attendableEvent(now)], endDate: { gt: new Date(now.getTime() - KEEP_AFTER_END_MS) }, registrations: { some: { userId, status: { not: "CANCELLED" } } } },
    select: eventSelect, orderBy: { startDate: "asc" }, take: 50,
  });
  return { version: COMPANION_VERSION, userId, syncedAt: now.toISOString(), events: events.map(publicEvent) };
}

/** Everything the companion shows of one event. Null without an own, active registration. */
export async function loadCompanionBundle(userId: string, eventId: number, now = new Date()): Promise<CompanionBundle | null> {
  const registration = await prisma.registration.findFirst({
    where: { userId, eventId, status: { not: "CANCELLED" }, event: attendableEvent(now) },
    select: {
      id: true, status: true, ticketId: true, expiresAt: true, checkedInAt: true, stayFeeCents: true, preferences: true, notificationsMuted: true,
      payments: { select: { paymentStatus: true } },
      registrationItems: { select: { priceAtBookingCents: true, product: { select: { id: true, name: true, type: true } } } },
      event: { select: {
        ...eventSelect, requireApproval: true, schedule: true, venueMap: true,
        communityEnabled: true, communityOpenAfterEnd: true, communityModerated: true,
        products: { select: { id: true, name: true, type: true } },
      } },
    },
  });
  if (!registration) return null;
  const { event } = registration;
  const savedRows = await prisma.savedSession.findMany({
    where: { userId, eventId }, select: { sessionKey: true, title: true, startTime: true, endTime: true, place: true },
  });

  const map = normalizeVenueMap(event.venueMap);
  const schedule = programSessions(event.schedule, venuePlaces(map));
  const input = { ...registration, requireApproval: event.requireApproval };
  const token = event.status === "CANCELLED" ? null : qrTokenIfEligible(eventId, registration.ticketId, input);
  const unpaid = !token && registration.status !== "WAITLISTED" && registration.expiresAt && registration.expiresAt > now;
  return {
    version: COMPANION_VERSION, userId, syncedAt: now.toISOString(),
    event: {
      ...publicEvent(event), hasMap: hasIndoorMap(map) || hasOutdoorMap(map),
      community: event.communityEnabled ? { openAfterEnd: event.communityOpenAfterEnd, moderated: event.communityModerated } : null,
    },
    registration: {
      id: registration.id, status: registration.status, muted: registration.notificationsMuted,
      tier: resolveTicketTier(registration.registrationItems, registration.preferences, event.products)?.name ?? null,
      checkedInAt: registration.checkedInAt?.toISOString() ?? null,
      payBy: unpaid ? registration.expiresAt?.toISOString() ?? null : null,
    },
    ticket: {
      number: registration.ticketId,
      qr: token && formatTicketQrPayload({ eventId, ticketId: registration.ticketId, token }),
      problem: token ? null : event.status === "CANCELLED" ? "The event is cancelled" : getCheckInEligibility({ ...input, scanOnce: false }).reason,
    },
    schedule,
    saved: savedRows.map(row => {
      const now = schedule.find(({ key, savable }) => savable && key === row.sessionKey);
      const seen = { title: row.title, start: row.startTime, end: row.endTime, place: row.place };
      const { title, start, end, place } = now ?? seen;
      const changed = now && (start !== seen.start || end !== seen.end || place !== seen.place);
      return { key: row.sessionKey, title, start, end, place, before: changed ? seen : null, removed: !now };
    }).sort((a, b) => a.start.localeCompare(b.start)),
  };
}
