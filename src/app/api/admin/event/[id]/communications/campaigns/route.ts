import { type NextRequest, NextResponse } from "next/server";
import { buildAudienceWhere } from "@/lib/communications/audience";
import { campaignStats, type Channel, estimateDurationMs } from "@/lib/communications/dispatcher";
import { authorizeCommunications } from "@/lib/communications/http";
import { campaignSchema } from "@/lib/communications/schemas";
import { prisma } from "@/lib/prisma/prisma";
import { parseBody } from "@/lib/rooms/http";

/** Communication history with audit fields and aggregated delivery outcomes. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorizeCommunications(req.headers, (await params).id, false);
  if ("response" in access) return access.response;
  try {
    const campaigns = await prisma.communicationCampaign.findMany({
      where: { eventId: access.eventId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const [{ stats, open }, users] = await Promise.all([
      campaignStats(campaigns.map((c) => c.id)),
      prisma.user.findMany({
        where: { id: { in: [...new Set(campaigns.map((c) => c.createdByUserId))] } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map(users.map((u) => [u.id, u.name]));
    return NextResponse.json({
      campaigns: campaigns.map((c) => ({
        ...c,
        createdBy: names.get(c.createdByUserId) ?? "Former admin",
        stats: stats[c.id] ?? { PENDING: 0, SENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0, UNCONFIRMED: 0 },
        // Remaining ms per channel: the whole audience while scheduled, open jobs while sending.
        remaining:
          c.status === "SCHEDULED" || c.status === "SENDING"
            ? Object.fromEntries(
                (c.channels as Channel[]).map((channel) => [
                  channel,
                  estimateDurationMs(c.status === "SCHEDULED" ? c.confirmedAudienceSize : (open[c.id]?.[channel] ?? 0), channel),
                ]),
              )
            : null,
      })),
    });
  } catch (error) {
    console.error("Listing communications failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

/** Queue a campaign. Delivery happens asynchronously in the dispatcher, never in this request. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorizeCommunications(req.headers, (await params).id, true);
  if ("response" in access) return access.response;
  const parsed = await parseBody(req, campaignSchema);
  if ("response" in parsed) return parsed.response;
  const { filter, category, channels, subject, body, scheduledAt, confirmedAudienceSize } = parsed.data;

  if (scheduledAt && scheduledAt.getTime() > Date.now() + 365 * 24 * 3600_000) {
    return NextResponse.json({ error: "Schedule at most one year ahead" }, { status: 422 });
  }

  try {
    const count = await prisma.registration.count({ where: buildAudienceWhere(access.eventId, filter, category) });
    if (count === 0) return NextResponse.json({ error: "The audience is empty" }, { status: 422 });
    if (count !== confirmedAudienceSize) {
      return NextResponse.json({ error: "The audience changed since the preview. Review and confirm again.", count }, { status: 409 });
    }
    const campaign = await prisma.communicationCampaign.create({
      data: {
        eventId: access.eventId,
        createdByAdminId: access.auth.adminId ?? "",
        createdByUserId: access.auth.user?.id ?? "",
        category,
        channels,
        subject,
        body,
        filter,
        confirmedAudienceSize,
        scheduledAt: scheduledAt ?? new Date(),
      },
    });
    return NextResponse.json({ campaign }, { status: 201 });
  } catch (error) {
    console.error("Creating communication failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
