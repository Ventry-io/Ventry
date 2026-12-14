import { type NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import { publishNotificationEvent } from "@/lib/notifications-live";

/** Marks a notification read; body `{ "read": false }` marks it unread again. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { read?: unknown } | null;
  const read = body?.read !== false;

  const { count } = await prisma.notification.updateMany({
    where: { id, userId: session.user.id },
    data: { read },
  });

  if (count === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Other tabs/devices of this user refresh their bell.
  await publishNotificationEvent(session.user.id);
  return NextResponse.json({ notification: { id, read } });
}
