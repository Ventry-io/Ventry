import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { forbiddenResponse } from "@/lib/auth/admin";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { getCheckInEligibility, resolveCheckInProducts, resolveTicketTier } from "@/lib/tickets/check-in";
import { rethrowIfExpectedPrerenderInterruption } from "@/lib/next/prerender";
import { ticketQrToken } from "@/lib/tickets/qr-token";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const eventId = Number((await params).id);
    if (Number.isNaN(eventId)) {
      return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    const authResult = await checkEventAdminAuth(eventId, req.headers);
    if (!authResult.authorized) {
      return forbiddenResponse(authResult.error);
    }

    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        name: true,
        scanOnce: true,
        requireApproval: true,
        updatedAt: true,
        products: {
          select: {
            id: true,
            name: true,
            type: true,
          },
        },
        registrations: {
          select: {
            id: true,
            ticketId: true,
            status: true,
            preferences: true,
            expiresAt: true,
            checkedInAt: true,
            checkInCount: true,
            stayFeeCents: true,
            user: {
              select: {
                name: true,
                legalName: true,
              },
            },
            registrationItems: {
              select: {
                priceAtBookingCents: true,
                product: {
                  select: {
                    id: true,
                    name: true,
                    type: true,
                  },
                },
              },
              orderBy: { createdAt: "asc" },
            },
            payments: {
              select: {
                paymentStatus: true,
              },
            },
          },
          orderBy: { ticketId: "asc" },
        },
      },
    });

    if (!event) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    const registrations = event.registrations.map((registration) => {
      const eligibility = getCheckInEligibility({
        status: registration.status,
        expiresAt: registration.expiresAt,
        checkedInAt: registration.checkedInAt,
        stayFeeCents: registration.stayFeeCents,
        payments: registration.payments,
        registrationItems: registration.registrationItems,
        scanOnce: event.scanOnce,
        requireApproval: event.requireApproval,
      });
      const resolvedProducts = resolveCheckInProducts(registration.registrationItems, registration.preferences, event.products);
      const ticketProduct = resolveTicketTier(registration.registrationItems, registration.preferences, event.products);
      const displayName = registration.user.name || registration.user.legalName || "Unnamed attendee";
      const legalName = registration.user.legalName || null;

      return {
        id: registration.id,
        ticketId: registration.ticketId,
        attendeeName: displayName,
        displayName,
        legalName,
        status: registration.status,
        checkedInAt: registration.checkedInAt?.toISOString() || null,
        checkInCount: registration.checkInCount,
        ticketTier: ticketProduct?.name || null,
        bookedItems: resolvedProducts.map(product => ({
          id: product.id,
          name: product.name,
          type: product.type,
        })),
        // Lets the offline scanner reject forged QR codes; this route is admin-only.
        qrToken: ticketQrToken(event.id, registration.ticketId),
        eligible: eligibility.eligible,
        eligibilityReason: eligibility.reason,
      };
    });

    return NextResponse.json({
      event: {
        id: event.id,
        name: event.name,
        scanOnce: event.scanOnce,
        snapshotUpdatedAt: new Date().toISOString(),
        eventUpdatedAt: event.updatedAt.toISOString(),
      },
      registrations,
    });
  } catch (error) {
    rethrowIfExpectedPrerenderInterruption(error);
    console.error("Check-in snapshot error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
