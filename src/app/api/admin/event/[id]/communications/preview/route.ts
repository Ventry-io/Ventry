import { type NextRequest, NextResponse } from "next/server";
import { buildAudienceWhere, maskRecipient } from "@/lib/communications/audience";
import { CHANNELS, estimateDurationMs } from "@/lib/communications/dispatcher";
import { authorizeCommunications } from "@/lib/communications/http";
import { previewSchema } from "@/lib/communications/schemas";
import { renderTemplate, validateTemplate } from "@/lib/communications/template";
import { prisma } from "@/lib/prisma/prisma";
import { parseBody } from "@/lib/rooms/http";

const SAMPLE_SIZE = 5;

/** Recipient count, masked sample and a rendered preview for the first sample recipient. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorizeCommunications(req.headers, (await params).id, false);
  if ("response" in access) return access.response;
  const parsed = await parseBody(req, previewSchema);
  if ("response" in parsed) return parsed.response;
  const { category, filter, subject, body } = parsed.data;

  try {
    const where = buildAudienceWhere(access.eventId, filter, category);
    const [count, sample, event] = await Promise.all([
      prisma.registration.count({ where }),
      prisma.registration.findMany({
        where,
        take: SAMPLE_SIZE,
        orderBy: { ticketId: "asc" },
        select: { ticketId: true, user: { select: { name: true } } },
      }),
      prisma.event.findUniqueOrThrow({ where: { id: access.eventId }, select: { name: true } }),
    ]);
    const recipients = sample.map((r) => maskRecipient(r.user.name, r.ticketId));
    const values = { name: recipients[0]?.name ?? "Attendee", eventName: event.name, ticketId: String(recipients[0]?.ticketId ?? 0) };
    return NextResponse.json({
      count,
      sample: recipients,
      /** Estimated ms until every recipient got the message, per channel, once dispatch starts. */
      estimates: Object.fromEntries(CHANNELS.map((channel) => [channel, estimateDurationMs(count, channel)])),
      errors: [...validateTemplate(subject), ...validateTemplate(body)],
      rendered: { subject: renderTemplate(subject, values), body: renderTemplate(body, values) },
    });
  } catch (error) {
    console.error("Communication preview failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
