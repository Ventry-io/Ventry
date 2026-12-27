import { type NextRequest, NextResponse } from "next/server";
import { authorizeCommunications } from "@/lib/communications/http";
import { prisma } from "@/lib/prisma/prisma";

/** Cancel a scheduled campaign. Only SCHEDULED matches, so a campaign already claimed by the dispatcher stays untouched. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; campaignId: string }> }) {
  const { id, campaignId } = await params;
  const access = await authorizeCommunications(req.headers, id, true);
  if ("response" in access) return access.response;
  try {
    const { count } = await prisma.communicationCampaign.updateMany({
      where: { id: campaignId, eventId: access.eventId, status: "SCHEDULED" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByAdminId: access.auth.adminId ?? null },
    });
    if (!count) return NextResponse.json({ error: "Only scheduled messages that have not started can be cancelled" }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Cancelling communication failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
