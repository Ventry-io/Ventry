import { type NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";
import EventMessageMail from "@/components/emails/EventMessageMail";
import { authorizeCommunications } from "@/lib/communications/http";
import { messageSchema } from "@/lib/communications/schemas";
import { renderTemplate } from "@/lib/communications/template";
import { renderComponentToHTML } from "@/lib/helpers/html";
import { sendMail } from "@/lib/mail";
import { prisma } from "@/lib/prisma/prisma";
import { parseBody } from "@/lib/rooms/http";

const testSchema = messageSchema.pick({ category: true, subject: true, body: true });

/** Send the rendered email to the requesting admin only, with sample placeholder values. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorizeCommunications(req.headers, (await params).id, true);
  if ("response" in access) return access.response;
  const parsed = await parseBody(req, testSchema);
  if ("response" in parsed) return parsed.response;
  const email = access.auth.user?.email;
  if (!email) return NextResponse.json({ error: "No email address on your account" }, { status: 422 });

  try {
    const event = await prisma.event.findUniqueOrThrow({ where: { id: access.eventId }, select: { name: true } });
    const values = { name: "Sample Attendee", eventName: event.name, ticketId: "1234" };
    const baseUrl = appUrl();
    const subject = `[TEST] ${renderTemplate(parsed.data.subject, values)}`;
    const html = await renderComponentToHTML(EventMessageMail, {
      eventName: event.name,
      subject,
      body: renderTemplate(parsed.data.body, values),
      eventUrl: `${baseUrl}/events/${access.eventId}`,
      unsubscribeUrl: parsed.data.category === "MARKETING" ? `${baseUrl}/events/${access.eventId}` : undefined,
    });
    const result = await sendMail(email, subject, html);
    if (!result.success) return NextResponse.json({ error: "The test email could not be sent" }, { status: 502 });
    return NextResponse.json({ ok: true, to: email });
  } catch (error) {
    console.error("Test communication failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
