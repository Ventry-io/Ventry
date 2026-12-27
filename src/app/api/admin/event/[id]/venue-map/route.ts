import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { forbiddenResponse } from "@/lib/auth/admin";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { mapRevision } from "@/lib/events/map-revision";
import { prisma } from "@/lib/prisma/prisma";
import { VenueMapSchema } from "@/types/schemas/event/venue-map";

const bodySchema = z.object({ map: VenueMapSchema, /** Of the map that the editor loaded or saved last. */ revision: z.string().max(100) }).strict();

const conflict = () => NextResponse.json({ error: "Someone else has changed this map in the meantime. Nothing was saved. Open the map in a new tab to see the current version." }, { status: 409 });

// PUT /api/admin/event/[id]/venue-map - replaces the venue map; visitors see it right away.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  const auth = await checkEventAdminAuth(id, req.headers, undefined, true);
  if (!auth.authorized) return forbiddenResponse(auth.error);
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues }, { status: 422 });
  const stored = await prisma.event.findUnique({ where: { id }, select: { venueMap: true } });
  if (!stored) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  if (mapRevision(stored.venueMap) !== body.data.revision) return conflict();
  // Matches only while the map is still the one compared above, so of two simultaneous saves one fails.
  const { count } = await prisma.event.updateMany({ where: { id, venueMap: { equals: stored.venueMap ?? {} } }, data: { venueMap: body.data.map } });
  if (!count) return conflict();
  return NextResponse.json({ message: "Map saved", revision: mapRevision(body.data.map) });
}
