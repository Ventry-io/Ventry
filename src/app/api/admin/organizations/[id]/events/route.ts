import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { checkAdminAuth } from "@/lib/auth/admin";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await checkAdminAuth(req.headers);
  if (!auth.authorized || !auth.adminId) return NextResponse.json({ error: auth.error }, { status: 403 });

  const { id: orgId } = await params;
  const isMember = await prisma.adminOrganizationMembership.findUnique({
    where: { adminId_organizationId: { adminId: auth.adminId, organizationId: orgId } },
  });
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const events = await prisma.event.findMany({
    where: { organizationId: orgId },
    select: { id: true, name: true },
    orderBy: { startDate: "desc" },
  });

  return NextResponse.json({ events });
}
