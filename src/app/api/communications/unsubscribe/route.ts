import { type NextRequest, NextResponse } from "next/server";
import { verifyUnsubscribeToken } from "@/lib/communications/unsubscribe";
import { prisma } from "@/lib/prisma/prisma";

async function unsubscribe(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const registrationId = params.get("registrationId");
  const token = params.get("token");
  if (!registrationId || !token || !verifyUnsubscribeToken(registrationId, token)) {
    return null;
  }
  const { count } = await prisma.registration.updateMany({ where: { id: registrationId }, data: { marketingOptOut: true } });
  if (!count) return null;
  return prisma.registration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
}

/** Browser click from the email footer. */
export async function GET(req: NextRequest) {
  const registration = await unsubscribe(req);
  if (!registration) return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 400 });
  return NextResponse.redirect(new URL(`/events/${registration.eventId}`, req.url));
}

/** RFC 8058 one-click unsubscribe from mail clients. */
export async function POST(req: NextRequest) {
  const registration = await unsubscribe(req);
  if (!registration) return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 400 });
  return NextResponse.json({ ok: true });
}
