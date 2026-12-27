import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { getSession } from "@/lib/auth/session";
import { normalizeStayPolicy } from "@/lib/events/accommodation";
import { Prisma } from "@/generated/prisma";
import { decrementProductStock, getOrInitProductStock, incrementProductStock } from "@/lib/redis";
import { countActiveRegistrations, releaseExpiredPendingRegistrations } from "@/lib/events/registration-capacity";
import { hasCheckInIdentity, hasBillingAddress } from "@/lib/user/profile-completion";
import { getEventViewer, visibleEventWhere } from "@/lib/events/public-event";
import { registrationPreferencesSchema, resolveStay, selectionError } from "@/lib/events/registration-selection";
import { z } from "zod";

const attendBodySchema = z.object({
    productIds: z.array(z.string()).max(100).optional(),
    productId: z.string().optional(),
    preferences: z.unknown().optional(),
});

/** A refusal the attendee can act on; everything else is reported as a plain 500. */
class RegistrationRefused extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
    }
}

const availabilityEventInclude = {
    products: {
        select: {
            id: true,
            name: true,
            type: true,
            capacity: true,
            soldCount: true,
            priceCents: true,
        },
        orderBy: {
            createdAt: "asc" as const,
        },
    },
} satisfies Prisma.EventInclude;

type AvailabilityEvent = Prisma.EventGetPayload<{
    include: typeof availabilityEventInclude;
}>;

const registrationEventInclude = {
    products: {
        orderBy: { createdAt: "asc" as const },
    },
} satisfies Prisma.EventInclude;

type RegistrationEvent = Prisma.EventGetPayload<{
    include: typeof registrationEventInclude;
}>;

function isTicketIdUniqueConstraintError(error: unknown) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
        return false;
    }

    const target = (error.meta as { target?: string[] | string } | undefined)?.target;
    if (Array.isArray(target)) {
        return target.includes("ticketId");
    }

    if (typeof target === "string") {
        return target.includes("ticketId");
    }

    return error.message.includes("ticketId");
}

async function syncRegistrationTicketSequence() {
    await prisma.$queryRawUnsafe(`
        SELECT setval(
            pg_get_serial_sequence('"Registration"', 'ticketId'),
            GREATEST(
                COALESCE((SELECT MAX("ticketId") FROM "Registration"), 1),
                (SELECT last_value FROM "Registration_ticketId_seq")
            ),
            true
        )
    `);
}

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const eventId = Number((await params).id);
        if (Number.isNaN(eventId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

        await releaseExpiredPendingRegistrations(eventId);

        // Same visibility as GET /api/event/[id]: drafts stay hidden from the public (#193).
        const event = await prisma.event.findFirst({
            where: visibleEventWhere(eventId, await getEventViewer(req.headers)),
            include: availabilityEventInclude
        }) as AvailabilityEvent | null;

        if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

        const availability = event.products.map(p => ({
            id: p.id,
            name: p.name,
            type: p.type,
            priceCents: p.priceCents,
            capacity: p.capacity,
            sold: p.soldCount,
            remaining: p.capacity === null ? 'Unlimited' : Math.max(0, p.capacity - p.soldCount),
            isSoldOut: p.capacity !== null && p.soldCount >= p.capacity
        }));

        return NextResponse.json({ 
            eventId: event.id,
            eventName: event.name,
            availability 
        });

    } catch (error) {
        console.error("Availability check error:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const reservedItems: string[] = []; // Track IDs we successfully reserved in Redis
    
    try {
        const session = await getSession();
        if (!session?.user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const identity = await prisma.user.findUnique({
            where: { id: session.user.id },
            select: { legalName: true, addressLine1: true, addressCity: true, addressPostalCode: true, addressCountry: true },
        });
        if (!identity || !hasCheckInIdentity(identity) || !hasBillingAddress(identity)) {
            return NextResponse.json({ error: "Add your legal name and billing address before booking a ticket." }, { status: 422 });
        }

        const eventId = Number((await params).id);
        if (Number.isNaN(eventId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

        await releaseExpiredPendingRegistrations(eventId);

        const parsedBody = attendBodySchema.safeParse(await req.json().catch(() => null));
        if (!parsedBody.success) {
            return NextResponse.json({ error: "Invalid request" }, { status: 400 });
        }
        const body = parsedBody.data;
        // Support both old format (single productId) and new format (productIds array)
        const productIds = Array.from(new Set((body.productIds ?? (body.productId ? [body.productId] : [])).filter(Boolean)));
        const parsedPreferences = registrationPreferencesSchema.safeParse(body.preferences ?? {});
        if (!parsedPreferences.success) {
            return NextResponse.json({ error: "Invalid registration preferences" }, { status: 400 });
        }
        const preferences = parsedPreferences.data;

        if (productIds.length === 0) {
             return NextResponse.json({ error: "No products selected" }, { status: 400 });
        }

        // 1. Verify event exists and is published
        const event = await prisma.event.findUnique({
            where: { id: eventId, status: 'PUBLISHED' },
            include: registrationEventInclude
        }) as RegistrationEvent | null;

        if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

        if (event.registrationOpensAt && new Date() < new Date(event.registrationOpensAt)) {
            return NextResponse.json({ error: "Registration is not yet open" }, { status: 403 });
        }
        if (event.endDate < new Date()) {
            return NextResponse.json({ error: "This event has already ended" }, { status: 403 });
        }

        // 2. Validate Products & Check Redis Availability
        const validProducts = event.products.filter(p => productIds.includes(p.id));
        if (validProducts.length !== productIds.length) {
             return NextResponse.json({ error: "One or more invalid products selected" }, { status: 400 });
        }
        const selectionProblem = selectionError(validProducts, event);
        if (selectionProblem) {
            return NextResponse.json({ error: selectionProblem }, { status: 400 });
        }

        // Categorize results
        const confirmedProductIds: string[] = [];
        const waitlistProductIds: string[] = [];
        let totalCents = 0;

        for (const product of validProducts) {
            if (product.capacity !== null) {
                await getOrInitProductStock(product.id, product.capacity, product.soldCount);
                const hasStock = await decrementProductStock(product.id);
                
                if (hasStock) {
                    reservedItems.push(product.id);
                    confirmedProductIds.push(product.id);
                    totalCents += product.priceCents;
                } else {
                    if (!product.allowWaitlist) {
                        throw new RegistrationRefused(`Product "${product.name}" is sold out.`, 403);
                    }
                    waitlistProductIds.push(product.id);
                }
            } else {
                // Unlimited
                confirmedProductIds.push(product.id);
                totalCents += product.priceCents;
            }
        }

        // A waitlisted ticket waitlists the whole booking: add-ons or a room alone must never confirm a registration.
        if (validProducts.some(p => p.type === "TICKET" && waitlistProductIds.includes(p.id))) {
            await Promise.all(reservedItems.map(id => incrementProductStock(id)));
            reservedItems.length = 0;
            waitlistProductIds.push(...confirmedProductIds.splice(0));
            totalCents = 0;
        }

        const serializedProducts = event.products.map(product => ({
            id: product.id,
            name: product.name,
            priceCents: product.priceCents,
            description: product.description,
            type: product.type,
            capacity: product.capacity,
            soldCount: product.soldCount
        }));
        const stayPolicy = normalizeStayPolicy(
            event.stayPolicy,
            serializedProducts,
            event.name,
            event.startDate,
            event.endDate
        );
        const stay = resolveStay(validProducts, preferences, { ...event, stayPolicy }, serializedProducts);
        // Stay fees belong to the room: a waitlisted room adds none until it is confirmed.
        // Stored on the registration so approval and check-in see them too (no payment row exists before approval).
        const stayFeeCents = stay.accommodationId && confirmedProductIds.includes(stay.accommodationId) ? stay.feeCents : 0;
        totalCents += stayFeeCents;

        const expiresAt = event.paymentDeadline;
        const requiresApprovalBeforePayment = Boolean(event.requireApproval);

        // 3. Database Transaction
        const runRegistrationTransaction = () => prisma.$transaction(async (tx) => {
            // Check existing registration
            const existing = await tx.registration.findUnique({
                where: { userId_eventId: { userId: session.user.id, eventId } },
                include: {
                    payments: {
                        select: {
                            paymentStatus: true
                        }
                    }
                }
            });

            const canReuseExistingRegistration =
                existing?.status === "CANCELLED" &&
                !existing.payments.some((payment) => payment.paymentStatus === "COMPLETED");

            if (existing && !canReuseExistingRegistration) {
                 throw new RegistrationRefused("Already registered for this event", 409);
            }

            if (event.maxRegistrations && confirmedProductIds.length > 0) {
                const activeRegistrationCount = await countActiveRegistrations(tx, eventId);
                if (activeRegistrationCount >= event.maxRegistrations) {
                    throw new RegistrationRefused("Registration is full", 403);
                }
            }

            const isFullyWaitlisted = confirmedProductIds.length === 0 && waitlistProductIds.length > 0;
            // Free and no approval needed: confirmed right away. As PENDING it would expire at the payment deadline.
            const isFreeConfirmed = !isFullyWaitlisted && totalCents === 0 && !requiresApprovalBeforePayment;
            const status = isFullyWaitlisted ? 'WAITLISTED' : isFreeConfirmed ? 'CONFIRMED' : 'PENDING';
            const selectedTicketId = validProducts.find((product) => product.type === "TICKET")?.id;
            const nextExpiresAt = requiresApprovalBeforePayment || isFreeConfirmed ? null : expiresAt;

            if (canReuseExistingRegistration && existing) {
                await tx.payment.updateMany({
                    where: {
                        registrationId: existing.id,
                        paymentStatus: "PENDING"
                    },
                    data: {
                        paymentStatus: "FAILED"
                    }
                });

                await tx.registrationItem.deleteMany({
                    where: {
                        registrationId: existing.id
                    }
                });

                await tx.waitlistEntry.deleteMany({
                    where: {
                        registrationId: existing.id
                    }
                });
            }

            const reg = canReuseExistingRegistration && existing
                ? await tx.registration.update({
                    where: {
                        id: existing.id
                    },
                    data: {
                        status,
                        expiresAt: nextExpiresAt,
                        stayFeeCents,
                        preferences: {
                            ...preferences,
                            accommodationId: stay.accommodationId,
                            earlyArrival: stay.earlyArrival,
                            lateDeparture: stay.lateDeparture,
                            productId: selectedTicketId,
                            productIds
                        } as Prisma.InputJsonValue
                    }
                })
                : await tx.registration.create({
                    data: {
                        userId: session.user.id,
                        eventId: eventId,
                        status: status,
                        expiresAt: nextExpiresAt,
                        stayFeeCents,
                        preferences: {
                            ...preferences,
                            accommodationId: stay.accommodationId,
                            earlyArrival: stay.earlyArrival,
                            lateDeparture: stay.lateDeparture,
                            productId: selectedTicketId,
                            productIds
                        } as Prisma.InputJsonValue
                    }
                });

            // Process Confirmed Items
            for (const pid of confirmedProductIds) {
                const p = validProducts.find(vp => vp.id === pid);
                if (!p) continue;

                await tx.registrationItem.create({
                    data: {
                        registrationId: reg.id,
                        productId: pid,
                        priceAtBookingCents: p.priceCents
                    }
                });
                
                // Increment DB Counter
                if (p.capacity !== null) {
                     const updated = await tx.product.updateMany({
                        where: { id: pid, soldCount: { lt: p.capacity } },
                        data: { soldCount: { increment: 1 } }
                    });
                    
                    if (updated.count === 0) {
                        throw new RegistrationRefused(`Product "${p.name}" just sold out. Please try again.`, 409);
                    }
                } else {
                    await tx.product.update({
                        where: { id: pid },
                        data: { soldCount: { increment: 1 } }
                    });
                }
            }

            // Process Waitlist Items
            for (const pid of waitlistProductIds) {
                 await tx.waitlistEntry.create({
                    data: {
                        registrationId: reg.id,
                        productId: pid
                    }
                });
            }

            let payment = null;
              if (totalCents > 0 && !isFullyWaitlisted && !requiresApprovalBeforePayment) {
                 payment = await tx.payment.create({
                    data: {
                        userId: session.user.id,
                        registrationId: reg.id,
                        amountCents: totalCents,
                        currency: 'EUR',
                        paymentStatus: 'PENDING',
                        paymentProvider: 'STRIPE'
                    }
                });
            }

            return { reg, payment, status };
        }, {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable
        });

        let result: Awaited<ReturnType<typeof runRegistrationTransaction>>;
        try {
            result = await runRegistrationTransaction();
        } catch (error) {
            if (!isTicketIdUniqueConstraintError(error)) {
                throw error;
            }

            await syncRegistrationTicketSequence();
            result = await runRegistrationTransaction();
        }

        return NextResponse.json({ 
            message: result.status === 'WAITLISTED' ? "Added to waitlist" : "Registration successful",
            registrationId: result.reg.id,
            paymentId: result.payment?.id,
            awaitingApproval: requiresApprovalBeforePayment && result.status !== 'WAITLISTED',
            status: result.status,
            confirmedProducts: confirmedProductIds,
            waitlistedProducts: waitlistProductIds
        }, { status: 201 });

    } catch (error) {
        console.error("Registration error:", error);
        
        if (reservedItems.length > 0) {
            await Promise.all(reservedItems.map(id => incrementProductStock(id)));
        }

        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
            return NextResponse.json({
                error: "Registration is busy right now. Please try again."
            }, { status: 409 });
        }

        if (error instanceof RegistrationRefused) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }

        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
