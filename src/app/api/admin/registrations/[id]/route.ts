import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { checkAdminAuth, adminEventFilter, checkEventAdminAuth, forbiddenResponse } from "@/lib/auth/admin";
import { NotificationType, type Prisma } from "@/generated/prisma";
import { renderComponentToHTML } from "@/lib/helpers/html";
import RegistrationUpdateMail from "@/components/emails/RegistrationUpdateMail";
import { sendMail } from "@/lib/mail";
import { allowsEventEmail } from "@/lib/notification-preferences";
import { cancelRegistrationAndReleaseCapacity, syncReleasedProductStocks } from "@/lib/events/registration-capacity";
import { createNotification } from "@/lib/notifications";
import { type RoomNotice, sendNotices } from "@/lib/rooms/common";
import { registrationPreferencesSchema } from "@/lib/events/registration-selection";
import { centsToEuros, MAX_PRICE_CENTS } from "@/lib/money";
import { z } from "zod";

type FinanceAction = "NONE" | "UPCHARGE_REQUIRED" | "MANUAL_REFUND_RECOMMENDED";

const registrationInclude = {
    payments: { orderBy: { createdAt: "desc" as const }, take: 1 },
    event: { include: { products: true } },
    registrationItems: {
        include: {
            product: true,
        },
    },
} satisfies Prisma.RegistrationInclude;

type RegistrationWithAdminContext = Prisma.RegistrationGetPayload<{
    include: typeof registrationInclude;
}>;

function isTicketProduct(
    product: { type: "TICKET" | "ACCOMMODATION" | "ADDON" } | undefined
) {
    return product?.type === "TICKET";
}

function summarizeRegistrationChanges(changes: Array<{ label: string; old: string; new: string }>) {
    const statusChange = changes.find((change) => change.label === "Registration Status");
    if (statusChange) {
        return `Status changed from ${statusChange.old} to ${statusChange.new}`;
    }

    const paymentChange = changes.find((change) => change.label === "Payment Status");
    if (paymentChange) {
        return `Payment status changed from ${paymentChange.old} to ${paymentChange.new}`;
    }

    const labels = changes.slice(0, 3).map((change) => change.label);
    return labels.length > 0 ? `Updated: ${labels.join(", ")}` : undefined;
}

// PATCH /api/admin/registrations/[id] - Update registration details by admin
export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const authResult = await checkAdminAuth(req.headers);
        if (!authResult.authorized) {
            return forbiddenResponse(authResult.error);
        }

        if (!authResult.adminId) {
            return NextResponse.json({ error: "Admin profile incomplete" }, { status: 403 });
        }

        const id = (await params).id;
        const body = await req.json();

        const {
            status,
            preferences: rawPreferences,
            customFieldData,
            paymentStatus,
            paymentAmountCents,
            notes: changeReason
        } = body;

        // Client JSON is never stored as-is (rule 10): parse preferences, bound custom field data.
        const parsedPreferences = rawPreferences === undefined ? undefined : adminPreferencesSchema.safeParse(rawPreferences);
        if (parsedPreferences && !parsedPreferences.success) {
            return NextResponse.json({ error: "Invalid preferences" }, { status: 400 });
        }
        const preferences = parsedPreferences?.data;
        if (customFieldData !== undefined && (typeof customFieldData !== "object" || customFieldData === null || Array.isArray(customFieldData) || JSON.stringify(customFieldData).length > 20_000)) {
            return NextResponse.json({ error: "Invalid custom field data" }, { status: 400 });
        }
        if (paymentStatus !== undefined && !["PENDING", "COMPLETED", "FAILED", "REFUNDED"].includes(paymentStatus)) {
            return NextResponse.json({ error: "Invalid payment status" }, { status: 400 });
        }
        if (paymentAmountCents !== undefined && !(Number.isSafeInteger(paymentAmountCents) && paymentAmountCents >= 0 && paymentAmountCents <= MAX_PRICE_CENTS)) {
            return NextResponse.json({ error: "Invalid payment amount" }, { status: 400 });
        }

        // 1. Fetch current state for diffing
        const current = await prisma.registration.findUnique({
            where: { id },
            include: registrationInclude
        }) as RegistrationWithAdminContext | null;

        if (!current) return NextResponse.json({ error: "Registration not found" }, { status: 404 });

        // Verify this admin owns the event this registration belongs to
        const eventFilter = await adminEventFilter(authResult.adminId);
        const accessible = await prisma.event.findFirst({
            where: { id: current.eventId, ...eventFilter },
            select: { id: true },
        });
        if (!accessible) return forbiddenResponse("No access to this registration");

        const writeAuth = await checkEventAdminAuth(current.eventId, undefined, req.headers, true);
        if (!writeAuth.authorized) return forbiddenResponse(writeAuth.error);

        if ((paymentStatus !== undefined && paymentStatus !== current.payments[0]?.paymentStatus) ||
            (paymentAmountCents !== undefined && paymentAmountCents !== current.payments[0]?.amountCents)) {
          const financeAuth = await checkEventAdminAuth(current.eventId, "STRIPE_FINANCES", req.headers, true);
          if (!financeAuth.authorized) return forbiddenResponse(financeAuth.error);
        }

        if (status !== undefined && !["PENDING", "CONFIRMED", "CANCELLED", "APPROVED", "WAITLISTED"].includes(status)) {
            return NextResponse.json({ error: "Invalid status" }, { status: 400 });
        }

        // Changing the ticket rewrites the pending payment, so it is a finance change too.
        // Same derivation as the edit form: booked item first, stored preference as fallback (waitlisted).
        const previousPreferences = (current.preferences ?? {}) as Record<string, unknown>;
        const currentTicketId = current.registrationItems.find(item => isTicketProduct(item.product))?.productId ?? previousPreferences.productId;
        const ticketChange = typeof preferences?.productId === "string" && preferences.productId !== currentTicketId;
        if (ticketChange) {
          const financeAuth = await checkEventAdminAuth(current.eventId, "STRIPE_FINANCES", req.headers, true);
          if (!financeAuth.authorized) return forbiddenResponse(financeAuth.error);
        }

        // Hotel nights cost money and are hotel staff's call: stay changes need HOTEL_MANAGEMENT (rule 16).
        const currentStay: Record<string, unknown> = {
            ...previousPreferences,
            accommodationId: current.registrationItems.find(item => item.product.type === "ACCOMMODATION")?.productId ?? previousPreferences.accommodationId,
        };
        const stayChange = preferences && (["needsHotel", "earlyArrival", "lateDeparture", "accommodationId"] as const)
            .some((key) => (preferences[key] ?? null) !== (currentStay[key] ?? null));
        if (stayChange) {
          const hotelAuth = await checkEventAdminAuth(current.eventId, "HOTEL_MANAGEMENT", req.headers, true);
          if (!hotelAuth.authorized) return forbiddenResponse(hotelAuth.error);
        }

        // Granting access (APPROVED, or CONFIRMED which is check-in eligible) requires EVENT_APPROVAL.
        if ((status === "APPROVED" || status === "CONFIRMED") && status !== current.status) {
          const approvalAuth = await checkEventAdminAuth(current.eventId, "EVENT_APPROVAL", req.headers);
          if (!approvalAuth.authorized) {
            return forbiddenResponse(approvalAuth.error ?? "EVENT_APPROVAL permission required");
          }
        }

        const changes: Array<{ label: string; old: string; new: string }> = [];

        // Helper to find product name
        const getProductName = (id?: string) => current.event.products.find(p => p.id === id)?.name || id || "None";

        // Diff Status
        if (status && status !== current.status) {
            changes.push({ label: "Registration Status", old: current.status, new: status });
        }

        // Diff Preferences (Badge/Hotel)
        const oldPref = current.preferences as Record<string, unknown>;
        if (preferences) {
            if (preferences.productId !== oldPref.productId) {
                changes.push({ label: "Badge Tier", old: getProductName(oldPref.productId as string), new: getProductName(preferences.productId) });
            }
            if (preferences.needsHotel !== oldPref.needsHotel) {
                changes.push({ label: "Hotel Room", old: oldPref.needsHotel ? "Yes" : "No", new: preferences.needsHotel ? "Yes" : "No" });
            }
            if (preferences.earlyArrival !== oldPref.earlyArrival) {
                changes.push({ label: "Early Arrival", old: oldPref.earlyArrival ? "Yes" : "No", new: preferences.earlyArrival ? "Yes" : "No" });
            }
            if (preferences.lateDeparture !== oldPref.lateDeparture) {
                changes.push({ label: "Late Departure", old: oldPref.lateDeparture ? "Yes" : "No", new: preferences.lateDeparture ? "Yes" : "No" });
            }
        }

        // Diff Payment
        const currentPayment = current.payments[0];
        if (paymentStatus && currentPayment && paymentStatus !== currentPayment.paymentStatus) {
            changes.push({ label: "Payment Status", old: currentPayment.paymentStatus, new: paymentStatus });
        }
        if (paymentAmountCents !== undefined && currentPayment && paymentAmountCents !== currentPayment.amountCents) {
            changes.push({ label: "Total Price", old: `${centsToEuros(currentPayment.amountCents)}€`, new: `${centsToEuros(paymentAmountCents)}€` });
        }

        // Diff Custom Fields
        if (customFieldData) {
            const oldData = current.customFieldData as Record<string, unknown>;
            for (const key in customFieldData) {
                if (JSON.stringify(customFieldData[key]) !== JSON.stringify(oldData[key])) {
                    changes.push({ label: `Field: ${key}`, old: String(oldData[key] || "Empty"), new: String(customFieldData[key]) });
                }
            }
        }

        // 2. Perform update in a transaction
        const roomNotices: RoomNotice[] = [];
        const registration = await prisma.$transaction(async (tx) => {
            // Find admin profile for current user
            const adminUserId = authResult.user?.id;
            if (!adminUserId) {
                throw new Error("Admin authentication failed");
            }

            const admin = await tx.admin.findUnique({
                where: { userId: adminUserId }
            });

            const isCancellingRegistration = status === "CANCELLED" && current.status !== "CANCELLED";
            const currentTicketItem = current.registrationItems.find((item) => isTicketProduct(item.product));
            const requestedTicketId = typeof preferences?.productId === "string" ? preferences.productId : undefined;
            const oldSelectionCents = current.registrationItems.reduce((sum, item) => sum + item.priceAtBookingCents, 0);
            const completedPayments = await tx.payment.findMany({
                where: {
                    registrationId: id,
                    paymentStatus: "COMPLETED"
                }
            });
            const completedCents = completedPayments.reduce((sum, payment) => sum + payment.amountCents, 0);

            let financeAction: FinanceAction = "NONE";
            let financeCents = 0;
            let releasedProductIds: string[] = [];

            if (isCancellingRegistration) {
                releasedProductIds = await cancelRegistrationAndReleaseCapacity(tx, id, roomNotices);
            } else {
                if (ticketChange && requestedTicketId) {
                    const nextTicketProduct = current.event.products.find((product) => product.id === requestedTicketId);
                    if (!nextTicketProduct || !isTicketProduct(nextTicketProduct)) {
                        throw new Error("Selected badge tier is invalid");
                    }

                    if (nextTicketProduct.capacity !== null && nextTicketProduct.soldCount >= nextTicketProduct.capacity) {
                        throw new Error("Selected badge tier is sold out");
                    }

                    if (currentTicketItem) {
                        await tx.registrationItem.update({
                            where: { id: currentTicketItem.id },
                            data: {
                                productId: requestedTicketId,
                                priceAtBookingCents: nextTicketProduct.priceCents
                            }
                        });

                        await tx.product.updateMany({
                            where: {
                                id: currentTicketItem.productId,
                                soldCount: { gt: 0 }
                            },
                            data: {
                                soldCount: { decrement: 1 }
                            }
                        });

                        await tx.product.update({
                            where: { id: requestedTicketId },
                            data: {
                                soldCount: { increment: 1 }
                            }
                        });
                    } else {
                        await tx.registrationItem.create({
                            data: {
                                registrationId: id,
                                productId: requestedTicketId,
                                priceAtBookingCents: nextTicketProduct.priceCents
                            }
                        });

                        await tx.product.update({
                            where: { id: requestedTicketId },
                            data: {
                                soldCount: { increment: 1 }
                            }
                        });
                    }
                }

                const refreshedItems = await tx.registrationItem.findMany({
                    where: { registrationId: id },
                    include: { product: true }
                });

                const newSelectionCents = refreshedItems.reduce((sum, item) => sum + item.priceAtBookingCents, 0);
                const selectionDelta = newSelectionCents - oldSelectionCents;
                const pendingPayment = await tx.payment.findFirst({
                    where: {
                        registrationId: id,
                        paymentStatus: "PENDING"
                    },
                    orderBy: { createdAt: "desc" }
                });
                const pendingCents = pendingPayment?.amountCents ?? 0;

                if (selectionDelta > 0) {
                    financeAction = "UPCHARGE_REQUIRED";
                    financeCents = selectionDelta;

                    if (pendingPayment) {
                        await tx.payment.update({
                            where: { id: pendingPayment.id },
                            data: {
                                amountCents: pendingCents + selectionDelta,
                                currency: "EUR",
                                paymentProvider: pendingPayment.paymentProvider || "STRIPE"
                            }
                        });
                    } else {
                        await tx.payment.create({
                            data: {
                                userId: current.userId,
                                registrationId: id,
                                amountCents: financeCents,
                                currency: "EUR",
                                paymentStatus: "PENDING",
                                paymentProvider: "STRIPE"
                            }
                        });
                    }
                } else {
                    if (selectionDelta < 0) {
                        const reduction = Math.abs(selectionDelta);

                        if (pendingPayment) {
                            if (pendingCents > reduction) {
                                await tx.payment.update({
                                    where: { id: pendingPayment.id },
                                    data: {
                                        amountCents: pendingCents - reduction
                                    }
                                });
                            } else {
                                await tx.payment.delete({ where: { id: pendingPayment.id } });
                            }
                        }

                        const remainingRefund = Math.max(0, reduction - pendingCents);
                        if (remainingRefund > 0) {
                            financeAction = "MANUAL_REFUND_RECOMMENDED";
                            financeCents = remainingRefund;
                        }
                    } else if (pendingPayment && pendingCents <= 0) {
                        await tx.payment.delete({ where: { id: pendingPayment.id } });
                    }
                }

                const approvalJustGranted = current.event.requireApproval && status === "APPROVED" && current.status !== "APPROVED";
                if (approvalJustGranted) {
                    const dueAfterApproval = Math.max(0, newSelectionCents + current.stayFeeCents - completedCents);
                    const activePendingPayment = await tx.payment.findFirst({
                        where: {
                            registrationId: id,
                            paymentStatus: "PENDING"
                        },
                        orderBy: { createdAt: "desc" }
                    });

                    if (dueAfterApproval > 0) {
                        if (activePendingPayment) {
                            await tx.payment.update({
                                where: { id: activePendingPayment.id },
                                data: {
                                    amountCents: dueAfterApproval,
                                    currency: "EUR",
                                    paymentProvider: activePendingPayment.paymentProvider || "STRIPE"
                                }
                            });
                        } else {
                            await tx.payment.create({
                                data: {
                                    userId: current.userId,
                                    registrationId: id,
                                    amountCents: dueAfterApproval,
                                    currency: "EUR",
                                    paymentStatus: "PENDING",
                                    paymentProvider: "STRIPE"
                                }
                            });
                        }

                        financeAction = "UPCHARGE_REQUIRED";
                        financeCents = dueAfterApproval;
                    }
                }
            }

            if (financeAction === "UPCHARGE_REQUIRED") {
                changes.push({ label: "Finance", old: "No adjustment", new: `Additional payment required (${centsToEuros(financeCents)}EUR)` });
            }
            if (financeAction === "MANUAL_REFUND_RECOMMENDED") {
                changes.push({ label: "Finance", old: "No adjustment", new: `Manual refund review recommended (${centsToEuros(financeCents)}EUR)` });
            }

            const updatedReg = await tx.registration.update({
                where: { id },
                data: {
                    ...(!isCancellingRegistration && status && { status }),
                    ...(!isCancellingRegistration && current.event.requireApproval && status === "APPROVED"
                        ? { expiresAt: current.event.paymentDeadline || null }
                        : {}),
                    ...(preferences && { preferences: preferences as Prisma.InputJsonValue }),
                    ...(customFieldData && { customFieldData: customFieldData as Prisma.InputJsonValue }),
                    ...(changeReason !== undefined && { notes: changeReason }),
                },
                include: {
                    user: { select: { name: true, email: true } },
                    event: { select: { id: true, name: true } },
                    payments: { orderBy: { createdAt: 'desc' }, take: 1 }
                }
            });

            // The form always echoes the payment it loaded: apply only real edits, and only to that payment,
            // never to an upcharge this transaction just created.
            const manualStatus = paymentStatus !== undefined && paymentStatus !== currentPayment?.paymentStatus;
            const manualAmount = paymentAmountCents !== undefined && paymentAmountCents !== currentPayment?.amountCents;
            if (currentPayment && (manualStatus || manualAmount)) {
                await tx.payment.updateMany({
                    where: { id: currentPayment.id },
                    data: {
                        ...(manualStatus && { paymentStatus }),
                        ...(manualAmount && { amountCents: paymentAmountCents })
                    }
                });
            }

            // Create history record
            if (changes.length > 0) {
                await tx.registrationHistory.create({
                    data: {
                        registrationId: id,
                        changedByAdminId: admin?.id || null,
                        action: "UPDATED",
                        changes: changes as Prisma.InputJsonValue,
                        notes: changeReason || null
                    }
                });
            }

            return {
                updatedReg,
                releasedProductIds,
                finance: {
                    action: financeAction,
                    amountCents: financeCents
                }
            };
        });

        await Promise.all([syncReleasedProductStocks(registration.releasedProductIds), sendNotices(roomNotices)]);

        // 3. Send notification email with diff (unless the attendee disabled email or muted the event)
        if (changes.length > 0 && await allowsEventEmail(registration.updatedReg.userId, registration.updatedReg.event.id)) {
            try {
                const eventUrl = `${process.env.BETTER_AUTH_URL || process.env.NEXTAUTH_URL || "https://local.dev:3443"}/events/${registration.updatedReg.event.id}`;
                
                const emailHTML = await renderComponentToHTML(RegistrationUpdateMail, {
                    userName: registration.updatedReg.user.name || "Attendee",
                    eventName: registration.updatedReg.event.name,
                    status: registration.updatedReg.status,
                    adminNotes: changeReason,
                    eventUrl,
                    changes // Pass the detected changes
                });

                await sendMail(
                    registration.updatedReg.user.email,
                    `Registration Changes: ${registration.updatedReg.event.name}`,
                    emailHTML
                );
            } catch (mailError) {
                console.error("Failed to send registration update email:", mailError);
            }

            try {
                const statusChanged = changes.some((change) => change.label === "Registration Status");
                await createNotification(
                    registration.updatedReg.userId,
                    NotificationType.EVENT,
                    statusChanged
                        ? `Registration status updated: ${registration.updatedReg.event.name}`
                        : `Registration updated: ${registration.updatedReg.event.name}`,
                    summarizeRegistrationChanges(changes),
                    `/events/${registration.updatedReg.event.id}#registration`,
                );
            } catch (notificationError) {
                console.error("Failed to create registration update notification:", notificationError);
            }
        }

        const refreshedPayments = await prisma.payment.findMany({
            where: { registrationId: registration.updatedReg.id },
            orderBy: { createdAt: 'desc' },
            take: 1
        });

        const refreshedItems = await prisma.registrationItem.findMany({
            where: { registrationId: registration.updatedReg.id }
        });
        const totalDueCents = refreshedItems.reduce((sum, item) => sum + item.priceAtBookingCents, 0);

        return NextResponse.json({
            message: "Registration updated successfully",
            registration: {
                ...registration.updatedReg,
                payments: refreshedPayments
            },
            finance: registration.finance,
            totals: {
                selectionTotalCents: totalDueCents
            }
        }, { status: 200 });

    } catch (error) {
        console.error("Error updating admin registration:", error);
        const message = error instanceof Error ? error.message : "Internal Server Error";
        if (message === "Selected badge tier is invalid") {
            return NextResponse.json({ error: message }, { status: 422 });
        }
        if (message === "Selected badge tier is sold out") {
            return NextResponse.json({ error: message }, { status: 409 });
        }
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

const adminPreferencesSchema = registrationPreferencesSchema.extend({
    productIds: z.array(z.string().max(64)).max(20).optional(),
});
