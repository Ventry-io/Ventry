import { type NextRequest, NextResponse } from "next/server";
import { authorizeCommunications } from "@/lib/communications/http";
import { prisma } from "@/lib/prisma/prisma";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; templateId: string }> }) {
  const { id, templateId } = await params;
  const access = await authorizeCommunications(req.headers, id, true);
  if ("response" in access) return access.response;
  const { count } = await prisma.communicationTemplate.deleteMany({ where: { id: templateId, eventId: access.eventId } });
  if (!count) return NextResponse.json({ error: "Template not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
