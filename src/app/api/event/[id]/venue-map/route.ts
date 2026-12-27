import { type NextRequest, NextResponse } from "next/server";
import { mapSessions } from "@/lib/events/map-sessions";
import { getEventViewer, visibleEventWhere } from "@/lib/events/public-event";
import { prisma } from "@/lib/prisma/prisma";
import { normalizeVenueMap } from "@/types/schemas/event/venue-map";

// GET /api/event/[id]/venue-map - the published map and the rooms of the program, as on the event page.
// An open page loads them again before it shows a route, so a moved session leads to its current room.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const event = await prisma.event.findFirst({ where: visibleEventWhere(id, await getEventViewer(req.headers)), select: { venueMap: true, schedule: true } });
  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ map: normalizeVenueMap(event.venueMap), sessions: mapSessions(event.schedule) }, { headers: { "Cache-Control": "private, no-store" } });
}
