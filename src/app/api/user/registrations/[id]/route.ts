import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";

const muteSchema = z.object({ notificationsMuted: z.boolean() }).strict();

// PATCH /api/user/registrations/[id] - mute or unmute notifications for one of the user's own events
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession(req.headers);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = muteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  // Scoped to the session user, so nobody can mute someone else's registration.
  const { count } = await prisma.registration.updateMany({
    where: { id: (await params).id, userId: session.user.id },
    data: parsed.data,
  });
  if (!count) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(parsed.data);
}
