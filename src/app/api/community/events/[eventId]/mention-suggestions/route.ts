import { type NextRequest, NextResponse } from "next/server";
import { PostStatus, RegistrationStatus } from "@/generated/prisma";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import { assertCanWriteInCommunity, assertCommunityEnabled, CommunityError, loadCommunityActor, loadCommunityEvent } from "@/lib/community/server";

export async function GET(req: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { eventId: eventIdStr } = await params;
  const eventId = parseInt(eventIdStr, 10);
  if (isNaN(eventId)) {
    return NextResponse.json({ error: "Invalid event ID" }, { status: 400 });
  }

  // Only people who may post here get suggestions; registrants appear only if they opted into the attendee list (#190).
  try {
    const [actor, event] = await Promise.all([loadCommunityActor(session.user.id), loadCommunityEvent(eventId)]);
    assertCommunityEnabled(event);
    if (!actor) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    await assertCanWriteInCommunity({ ...actor }, { ...event, communityOpenAfterEnd: true, communityAttendeesOnly: true });
  } catch (error) {
    if (error instanceof CommunityError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }

  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";

  const users = await prisma.user.findMany({
    where: {
      ...(q ? { username: { contains: q, mode: "insensitive" } } : {}),
      OR: [
        { communityPosts: { some: { eventId, status: PostStatus.APPROVED } } },
        {
          communityComments: {
            some: { post: { eventId }, status: PostStatus.APPROVED, deletedAt: null },
          },
        },
        {
          registrations: {
            some: {
              eventId,
              status: { in: [RegistrationStatus.APPROVED, RegistrationStatus.CONFIRMED, RegistrationStatus.PENDING] },
              preferences: { path: ["showOnAttendees"], equals: true },
            },
          },
        },
      ],
    },
    select: { id: true, name: true, username: true },
    take: 10,
    orderBy: { username: "asc" },
  });

  return NextResponse.json({
    users: users
      .filter(u => u.username)
      .map(u => ({ id: u.id, username: u.username!, name: u.name || u.username! })),
  });
}
