import { serverEnv } from "@/env/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { programSessions, sessionState } from "@/lib/companion/program";
import { loadCompanionBundle } from "@/lib/companion/server";
import { runCompanionWatch, sendPaymentReminder, sendSessionReminder } from "@/lib/companion/watch";
import { createNotification } from "@/lib/notifications";
import { prisma } from "@/lib/prisma/prisma";
import { pushConfig, sendPush } from "@/lib/push/send";

/**
 * Test tools for a developer machine, see docs/debug-api.md. The file name keeps this route out of `next build`
 * (next.config.ts) and out of the Docker image (.dockerignore). The checks below are the second barrier.
 */
const HOST = "ventry.localhost:3443";
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];
const MIN_SECRET = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();
const isLocalDatabase = (url = "") => URL.canParse(url) && /^postgres(ql)?:$/.test(new URL(url).protocol) && LOCAL.includes(new URL(url).hostname);

function isAllowed(req: NextRequest) {
  const { DATABASE_URL, DEBUG_API_SECRET: secret = "" } = serverEnv;
  return process.env.NODE_ENV === "development" && req.headers.get("host") === HOST && isLocalDatabase(DATABASE_URL)
    && secret.length >= MIN_SECRET && timingSafeEqual(digest(req.headers.get("x-debug-secret") ?? ""), digest(secret));
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
/** The same answer for every reason, so nobody learns that the route exists. */
const hidden = () => json({ error: "Not found" }, 404);

const user = z.string().min(1).max(200);
const message = {
  user, title: z.string().min(1).max(200), body: z.string().max(1000).optional(),
  link: z.string().max(500).regex(/^\/(?![/\\])/, "Only a path on this site").optional(),
};
const session = { user, eventId: z.int().positive(), sessionKey: z.string().max(200).optional() };
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("notification"), ...message, channels: z.array(z.enum(["IN_APP", "PUSH", "TELEGRAM"])).min(1).optional() }).strict(),
  z.object({ action: z.literal("push"), ...message }).strict(),
  z.object({ action: z.literal("session-change"), ...session, change: z.enum(["place", "time", "removed"]) }).strict(),
  z.object({ action: z.literal("session-reminder"), ...session }).strict(),
  z.object({ action: z.literal("payment-reminder"), user, eventId: z.int().positive() }).strict(),
]);

const findUser = (value: string) => prisma.user.findFirst({ where: { OR: [{ id: value }, { email: value.toLowerCase() }] }, select: { id: true } });

// GET /api/debug?user=<id or email> - what can be tested with this user
export async function GET(req: NextRequest) {
  if (!isAllowed(req)) return hidden();
  const found = await findUser(req.nextUrl.searchParams.get("user") ?? "");
  if (!found) return json({ error: "Unknown user" }, 404);
  const [devices, registrations, saved] = await Promise.all([
    prisma.pushSubscription.count({ where: { userId: found.id, session: { expiresAt: { gt: new Date() } } } }),
    prisma.registration.findMany({ where: { userId: found.id }, select: { status: true, notificationsMuted: true, event: { select: { id: true, name: true, schedule: true } } } }),
    prisma.savedSession.findMany({ where: { userId: found.id }, select: { eventId: true, sessionKey: true, title: true } }),
  ]);
  return json({
    userId: found.id, pushConfigured: !!pushConfig(), pushDevices: devices, savedSessions: saved,
    registrations: registrations.map(({ event, ...registration }) => ({
      eventId: event.id, event: event.name, ...registration,
      sessions: programSessions(event.schedule, []).filter(({ savable }) => savable).map(({ key, title }) => ({ key, title })),
    })),
  });
}

// POST /api/debug - send test messages to one user
export async function POST(req: NextRequest) {
  if (!isAllowed(req)) return hidden();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: z.prettifyError(parsed.error) }, 400);
  const input = parsed.data;
  const found = await findUser(input.user);
  if (!found) return json({ error: "Unknown user" }, 404);
  const userId = found.id;

  if (input.action === "notification") {
    const { title, body, link, channels = ["IN_APP", "PUSH"] } = input;
    const created = await createNotification(userId, "EVENT", title, body, link, { channels });
    return json({ notificationId: created?.id ?? null, channels });
  }
  if (input.action === "push") return json({ accepted: await sendPush(userId, input), pushConfigured: !!pushConfig() });

  const bundle = await loadCompanionBundle(userId, input.eventId);
  if (!bundle) return json({ error: "The user has no active registration for this event" }, 404);
  if (input.action === "payment-reminder") {
    await sendPaymentReminder(userId, input.eventId, bundle.event.name);
    return json({ sent: true });
  }
  const target = bundle.schedule.find(({ key, savable }) => savable && (!input.sessionKey || key === input.sessionKey));
  if (!target) return json({ error: "The program has no such session" }, 404);
  if (input.action === "session-reminder") {
    await sendSessionReminder(userId, input.eventId, target);
    return json({ sent: true, session: target.title });
  }

  // The event stays as it is, because other users see it too. Only what this user saw before becomes different.
  const before = {
    place: input.change === "place" ? "Old room (debug)" : target.place,
    start: input.change === "time" ? `${target.start.slice(0, 10)}T${target.start.endsWith("00:01") ? "00:02" : "00:01"}` : target.start,
    end: target.end,
  };
  const sessionKey = input.change === "removed" ? `debug-${target.key}` : target.key;
  const seen = { title: target.title, startTime: before.start, endTime: before.end, place: before.place, alerted: sessionState(before) };
  await prisma.savedSession.upsert({
    where: { userId_eventId_sessionKey: { userId, eventId: input.eventId, sessionKey } },
    create: { userId, eventId: input.eventId, sessionKey, ...seen }, update: seen,
  });
  // The same run that the scheduler does every few seconds.
  await runCompanionWatch();
  const after = await prisma.savedSession.findUnique({ where: { userId_eventId_sessionKey: { userId, eventId: input.eventId, sessionKey } }, select: { alerted: true } });
  return json({ session: target.title, change: input.change, processed: after?.alerted !== seen.alerted });
}
