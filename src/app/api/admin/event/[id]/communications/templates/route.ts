import { type NextRequest, NextResponse } from "next/server";
import { authorizeCommunications } from "@/lib/communications/http";
import { templateSchema } from "@/lib/communications/schemas";
import { prisma } from "@/lib/prisma/prisma";
import { parseBody } from "@/lib/rooms/http";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorizeCommunications(req.headers, (await params).id, false);
  if ("response" in access) return access.response;
  const templates = await prisma.communicationTemplate.findMany({
    where: { eventId: access.eventId },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ templates });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorizeCommunications(req.headers, (await params).id, true);
  if ("response" in access) return access.response;
  const parsed = await parseBody(req, templateSchema);
  if ("response" in parsed) return parsed.response;
  const template = await prisma.communicationTemplate.create({ data: { ...parsed.data, eventId: access.eventId } });
  return NextResponse.json({ template }, { status: 201 });
}
