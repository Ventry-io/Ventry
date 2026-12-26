import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { forbiddenResponse } from "@/lib/auth/admin";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { prisma } from "@/lib/prisma/prisma";
import { VenueMapSchema } from "@/types/schemas/event/venue-map";

const bodySchema = z.object({ map: VenueMapSchema }).strict();

// PUT /api/admin/event/[id]/venue-map - replaces the venue map; visitors see it right away.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  const auth = await checkEventAdminAuth(id, req.headers, undefined, true);
  if (!auth.authorized) return forbiddenResponse(auth.error);
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues }, { status: 422 });
  await prisma.event.update({ where: { id }, data: { venueMap: body.data.map }, select: { id: true } });
  return NextResponse.json({ message: "Map saved" });
}
