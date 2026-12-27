import { type NextRequest, NextResponse } from "next/server";
import { mapRevision } from "@/lib/events/map-revision";
import { mapSessions } from "@/lib/events/map-sessions";
import { getEventViewer, visibleEventWhere } from "@/lib/events/public-event";
import { prisma } from "@/lib/prisma/prisma";
import { countRequests } from "@/lib/redis";
import { normalizeVenueMap } from "@/types/schemas/event/venue-map";

/** Per minute and address. High, because all visitors in the Wi-Fi of a venue can share one address. */
const MAX_LOADS = 1_200;
/** The proxy appends the address it saw, so only the last entry cannot be made up by the caller. */
const addressOf = (headers: Headers) => headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";

// GET /api/event/[id]/venue-map - the published map and the rooms of the program, as on the event page.
// An open page loads them again before it shows a route, so a moved session leads to its current room.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  // Without the counter, navigation keeps working.
  const loads = await countRequests(`venue-map:${addressOf(req.headers)}`).catch(() => 0);
  if (loads > MAX_LOADS) return NextResponse.json({ error: "Too many requests. Try again in a minute." }, { status: 429, headers: { "Retry-After": "60" } });
  const event = await prisma.event.findFirst({ where: visibleEventWhere(id, await getEventViewer(req.headers)), select: { venueMap: true, schedule: true } });
  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const sessions = mapSessions(event.schedule);
  // "no-cache" lets the browser keep a copy, but it has to ask every time whether the copy is still current.
  const headers = { "Cache-Control": "private, no-cache", ETag: `"${mapRevision([event.venueMap, sessions])}"` };
  // A proxy that compresses the response marks the tag as weak.
  const known = req.headers.get("if-none-match")?.split(",").map(tag => tag.trim().replace(/^W\//, ""));
  if (known?.includes(headers.ETag)) return new NextResponse(null, { status: 304, headers });
  return NextResponse.json({ map: normalizeVenueMap(event.venueMap), sessions }, { headers });
}
