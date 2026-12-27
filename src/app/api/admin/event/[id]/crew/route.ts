import { type NextRequest, NextResponse } from "next/server";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { prisma } from "@/lib/prisma/prisma";
import { crewEventUpdateSchema } from "@/types/schemas/crew";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const eventId = Number((await params).id);
  if (Number.isNaN(eventId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const auth = await checkEventAdminAuth(eventId, req.headers);
  if (!auth.authorized) return NextResponse.json({ error: auth.error || "Forbidden" }, { status: 403 });

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  if (!event?.organizationId)
    return NextResponse.json({ error: "This event has no organization crew" }, { status: 404 });

  const [members, departments] = await Promise.all([
    prisma.adminOrganizationMembership.findMany({
      where: { organizationId: event.organizationId },
      select: {
        id: true,
        adminId: true,
        accessLevel: true,
        admin: { select: { user: { select: { id: true, name: true, email: true, image: true } } } },
        crewAssignments: {
          where: { eventId },
          select: { departmentId: true, role: true, department: { select: { name: true } } },
        },
      },
      orderBy: { joinedAt: "asc" },
    }),
    prisma.crewDepartment.findMany({
      where: { organizationId: event.organizationId, OR: [{ eventId: null }, { eventId }] },
      orderBy: { name: "asc" },
    }),
  ]);

  const registeredUserIds = new Set(
    (
      await prisma.registration.findMany({
        where: { eventId, userId: { in: members.map((m) => m.admin.user.id) } },
        select: { userId: true },
      })
    ).map((r) => r.userId),
  );

  return NextResponse.json({
    members: members.map((m) => ({
      membershipId: m.id,
      adminId: m.adminId,
      accessLevel: m.accessLevel,
      admin: m.admin,
      assignment: m.crewAssignments[0] ?? null,
      registered: registeredUserIds.has(m.admin.user.id),
    })),
    departments,
    canWrite: !!auth.canWrite,
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const eventId = Number((await params).id);
  if (Number.isNaN(eventId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

  const auth = await checkEventAdminAuth(eventId, req.headers, undefined, true);
  if (!auth.authorized) return NextResponse.json({ error: auth.error || "Forbidden" }, { status: 403 });

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  if (!event?.organizationId)
    return NextResponse.json({ error: "This event has no organization crew" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = crewEventUpdateSchema.safeParse(body);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  const data = parsed.data;

  const membership = await prisma.adminOrganizationMembership.findFirst({
    where: { id: data.membershipId, organizationId: event.organizationId },
  });
  if (!membership) return NextResponse.json({ error: "Member not found in this organization" }, { status: 404 });

  if (data.action === "unassign") {
    await prisma.crewAssignment.deleteMany({ where: { eventId, membershipId: membership.id } });
    return NextResponse.json({ success: true });
  }

  if (data.departmentId) {
    const department = await prisma.crewDepartment.findFirst({
      where: { id: data.departmentId, organizationId: event.organizationId },
    });
    if (!department || (department.eventId && department.eventId !== eventId))
      return NextResponse.json({ error: "Department does not belong to this event" }, { status: 400 });
  }

  await prisma.crewAssignment.upsert({
    where: { eventId_membershipId: { eventId, membershipId: membership.id } },
    create: { eventId, membershipId: membership.id, departmentId: data.departmentId, role: data.role },
    update: { departmentId: data.departmentId, role: data.role },
  });

  return NextResponse.json({ success: true });
}
