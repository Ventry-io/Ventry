import type { NextRequest } from "next/server";
import { sessionState } from "@/lib/companion/program";
import { companionJson, companionSession, loadCompanionBundle } from "@/lib/companion/server";
import { prisma } from "@/lib/prisma/prisma";

type Context = { params: Promise<{ id: string; key: string }> };
/** Far more than a program has. */
const MAX_SAVED = 500;

async function parse({ params }: Context) {
  const { id, key } = await params;
  const eventId = Number(id);
  return Number.isInteger(eventId) && eventId > 0 && eventId < 2 ** 31 && key.length <= 200 ? { eventId, sessionKey: key } : null;
}

// PUT /api/companion/v1/events/[id]/saved/[key] - save a session, or confirm that its change was seen
export async function PUT(req: NextRequest, context: Context) {
  const { userId, denied } = await companionSession(req);
  if (denied) return denied;
  const target = await parse(context);
  const bundle = target && await loadCompanionBundle(userId, target.eventId);
  if (!target || !bundle) return companionJson({ error: "Not found" }, 404);
  const session = bundle.schedule.find(({ key, savable }) => savable && key === target.sessionKey);
  if (!session) return companionJson({ error: "This session is no longer on the program" }, 409);
  if (bundle.saved.length >= MAX_SAVED && !bundle.saved.some(({ key }) => key === session.key)) return companionJson({ error: "Too many saved sessions" }, 409);
  const { title, start: startTime, end: endTime, place } = session;
  const seen = { title, startTime, endTime, place, alerted: sessionState(session) };
  await prisma.savedSession.upsert({
    where: { userId_eventId_sessionKey: { userId, ...target } },
    create: { userId, ...target, ...seen }, update: seen,
  });
  return companionJson({ saved: true });
}

// DELETE /api/companion/v1/events/[id]/saved/[key] - remove a session from the own schedule
export async function DELETE(req: NextRequest, context: Context) {
  const { userId, denied } = await companionSession(req);
  if (denied) return denied;
  const target = await parse(context);
  if (!target) return companionJson({ error: "Not found" }, 404);
  await prisma.savedSession.deleteMany({ where: { userId, ...target } });
  return companionJson({ saved: false });
}
