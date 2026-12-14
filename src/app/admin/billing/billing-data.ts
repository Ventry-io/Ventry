import { withEventScope } from "@/lib/events/admin-context";
import { getAdminFinanceAccess } from "@/lib/auth/admin";
import { prisma } from "@/lib/prisma/prisma";
import { estimatePlatformFeesCents } from "@/lib/billing/platformFee";

export async function getBillingData(adminId: string, orgScope?: string, eventId?: string) {
    const { eventFilter, hasRestrictedOrganizations } = await getAdminFinanceAccess(adminId, orgScope);
    if (!eventFilter) return null;
    const paymentEventFilter = { registration: { event: eventId ? withEventScope(eventFilter, eventId) : eventFilter } };

    const [byStatus, recentPayments, revenueByEvent, completedForFeeEstimate] = await Promise.all([
        prisma.payment.groupBy({
            by: ["paymentStatus"],
            where: paymentEventFilter,
            _sum: { amountCents: true },
            _count: { _all: true },
        }),
        prisma.payment.findMany({
            where: paymentEventFilter,
            orderBy: { createdAt: "desc" },
            take: 1000,
            include: {
                user: { select: { name: true, email: true } },
                registration: {
                    include: {
                        event: {
                            select: {
                                name: true,
                                owner: { select: { user: { select: { name: true } } } },
                                organization: { select: { name: true } },
                            },
                        },
                    },
                },
            },
        }),
        prisma.payment.groupBy({
            by: ["registrationId"],
            where: { paymentStatus: "COMPLETED", ...paymentEventFilter },
            _sum: { amountCents: true },
        }),
        prisma.payment.findMany({
            where: { paymentStatus: "COMPLETED", ...paymentEventFilter },
            orderBy: { createdAt: "asc" },
            select: { amountCents: true, registration: { select: { eventId: true } } },
        }),
    ]);

    const statusMap = Object.fromEntries(
        byStatus.map((s) => [s.paymentStatus, { sumCents: s._sum.amountCents ?? 0, count: s._count._all }])
    );

    const completed = statusMap.COMPLETED ?? { sumCents: 0, count: 0 };
    const pending = statusMap.PENDING ?? { sumCents: 0, count: 0 };
    const failed = statusMap.FAILED ?? { sumCents: 0, count: 0 };
    const refunded = statusMap.REFUNDED ?? { sumCents: 0, count: 0 };

    // Approximate Stripe fee: 1.5% + EUR 0.25 per completed transaction.
    const stripeFeesCents = Math.round(completed.count * 25 + completed.sumCents * 0.015);
    // Our own cut (Stripe Connect application_fee_amount), same free-ticket
    // threshold per event as the real charge — see src/lib/billing/platformFee.ts.
    const platformFeesCents = estimatePlatformFeesCents(
        completedForFeeEstimate.map((p) => ({ amountCents: p.amountCents, eventId: p.registration.eventId })),
    );
    const netRevenueCents = completed.sumCents - stripeFeesCents - platformFeesCents;

    return {
        hasRestrictedOrganizations,
        completed,
        pending,
        failed,
        refunded,
        stripeFeesCents,
        platformFeesCents,
        netRevenueCents,
        recentPayments,
        revenueByEvent,
    };
}
