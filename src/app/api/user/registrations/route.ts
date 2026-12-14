import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { getSession } from "@/lib/auth/session";
import { rethrowIfExpectedPrerenderInterruption } from "@/lib/next/prerender";
import { qrTokenIfEligible } from "@/lib/tickets/qr-token";

export async function GET(req: NextRequest) {
    try {
        const session = await getSession(req.headers);
        if (!session?.user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // Own registrations only. The organizer flag isAdmin is self-service and never grants access to other users (#182).
        const userId = new URL(req.url).searchParams.get("userId");
        if (userId && userId !== session.user.id) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const registrations = await prisma.registration.findMany({
            where: { userId: session.user.id },
            include: {
                event: {
                    select: {
                        id: true,
                        name: true,
                        startDate: true,
                        requireApproval: true,
                        location: {
                            select: { city: true }
                        }
                    }
                },
                payments: {
                    select: {
                        amountCents: true,
                        currency: true,
                        paymentStatus: true
                    }
                },
                registrationItems: { select: { priceAtBookingCents: true } }
            },
            orderBy: { createdAt: 'desc' }
        });

        return NextResponse.json({
            registrations: registrations.map(({ event: { requireApproval, ...event }, registrationItems, ...registration }) => ({
                ...registration,
                event,
                qrToken: qrTokenIfEligible(event.id, registration.ticketId, { ...registration, registrationItems, requireApproval }),
            })),
        }, { status: 200 });
    } catch (error) {
        rethrowIfExpectedPrerenderInterruption(error);
        console.error("Error fetching user registrations:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
