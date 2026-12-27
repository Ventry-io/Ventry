import { type NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import type { NotificationType } from "@/generated/prisma";
import { publishNotificationEvent } from "@/lib/notifications-live";

const VALID_TYPES = new Set<string>(["COMMENT", "EVENT", "COMMUNITY", "SYSTEM"]);

// Keyset cursor "<createdAt ISO>_<id>": still valid when the row it points at was deleted meanwhile.
const encodeCursor = (n: { createdAt: Date; id: string }) => `${n.createdAt.toISOString()}_${n.id}`;
function decodeCursor(raw: string) {
  const sep = raw.indexOf("_");
  const createdAt = new Date(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  return sep > 0 && id && !Number.isNaN(createdAt.getTime()) ? { createdAt, id } : null;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const rawLimit = Number.parseInt(searchParams.get("limit") ?? "", 10);
  const limit = Number.isNaN(rawLimit) ? 20 : Math.min(Math.max(rawLimit, 1), 50);
  const rawCursor = searchParams.get("cursor");
  const cursor = rawCursor ? decodeCursor(rawCursor) : null;
  if (rawCursor && !cursor) {
    return NextResponse.json({ error: "Invalid cursor" }, { status: 400 });
  }
  const rawType = searchParams.get("type");
  const type = rawType && VALID_TYPES.has(rawType) ? (rawType as NotificationType) : undefined;
  const unreadOnly = searchParams.get("unread") === "1";

  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: {
        userId: session.user.id,
        ...(type ? { type } : {}),
        ...(unreadOnly ? { read: false } : {}),
        ...(cursor
          ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }
          : {}),
      },
      // id breaks createdAt ties so pages never skip or repeat rows.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    }),
    prisma.notification.count({
      where: { userId: session.user.id, read: false },
    }),
  ]);

  const hasMore = notifications.length > limit;
  const page = hasMore ? notifications.slice(0, limit) : notifications;

  return NextResponse.json({
    notifications: page,
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    unreadCount,
  });
}

export async function DELETE() {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { count } = await prisma.notification.deleteMany({
    where: { userId: session.user.id },
  });

  await publishNotificationEvent(session.user.id);
  return NextResponse.json({ deleted: count });
}
