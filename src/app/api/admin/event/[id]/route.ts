import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import type { Prisma } from "@/generated/prisma";
import { forbiddenResponse } from "@/lib/auth/admin";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { deleteEventMedia } from "@/lib/supabase";
import { eurosToCents } from "@/lib/money";
import { adminUpdateEventSchema } from "@/types/schemas/event/admin";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { StayPolicySchema } from "@/types/schemas/event/accommodation";

// Stored JSON holds date strings, parsed input holds Dates: compare both through the schema and JSON.
const sameStayPolicy = (next: unknown, stored: unknown) => {
    const parsed = StayPolicySchema.safeParse(stored ?? {});
    return parsed.success && isDeepStrictEqual(JSON.parse(JSON.stringify(next)), JSON.parse(JSON.stringify(parsed.data)));
};

// GET /api/admin/event/[id] - Get full event details for admin
export async function GET(
    _req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const id = Number((await params).id);
        if (Number.isNaN(id)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

        const authResult = await checkEventAdminAuth(id);
        if (!authResult.authorized) {
            return forbiddenResponse(authResult.error);
        }

        const event = await prisma.event.findUnique({
            where: { id },
            include: {
                location: true,
                products: {
                    orderBy: { createdAt: "asc" }
                },
                _count: {
                    select: { registrations: true }
                }
            }
        });

        if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

        return NextResponse.json({ event }, { status: 200 });
    } catch (error) {
        console.error("Error getting admin event:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

// PATCH /api/admin/event/[id] - Update an event
export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const id = Number((await params).id);
        if (Number.isNaN(id)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

        const authResult = await checkEventAdminAuth(id, req.headers, undefined, true);
        if (!authResult.authorized) {
            return forbiddenResponse(authResult.error);
        }

        const body = await req.json();
        // zod 4 keeps `.default()` values under `.partial()`: drop every key the client did not send, otherwise a
        // rename would reset requireApproval/scanOnce/community flags and wipe products, custom fields and schedule.
        const parsed = adminUpdateEventSchema.parse(body);
        const validatedData = Object.fromEntries(
            Object.entries(parsed).filter(([key]) => key in body),
        ) as typeof parsed;

        // Same split as registration PATCH (rule 16): plain WRITE access may edit texts, not prices, approval or hotel.
        const current = await prisma.event.findUnique({
            where: { id },
            select: { requireApproval: true, stayPolicy: true, products: { select: { id: true, priceCents: true, capacity: true, type: true } } },
        });
        if (!current) return NextResponse.json({ error: "Event not found" }, { status: 404 });
        // Any added, removed or retyped product changes ticketing, free ones included (free = instantly CONFIRMED).
        const sentProducts = validatedData.products;
        const priceChanged = sentProducts && (
            current.products.some((c) => !sentProducts.some((p) => p.id === c.id)) ||
            sentProducts.some((p) => {
                const before = current.products.find((c) => c.id === p.id);
                return !before || before.priceCents !== eurosToCents(p.price) || before.capacity !== p.capacity || before.type !== p.type;
            })
        );
        const needed = [
            priceChanged && "STRIPE_FINANCES",
            validatedData.requireApproval !== undefined && validatedData.requireApproval !== current.requireApproval && "EVENT_APPROVAL",
            validatedData.stayPolicy !== undefined && !sameStayPolicy(validatedData.stayPolicy, current.stayPolicy) && "HOTEL_MANAGEMENT",
        ].filter((permission): permission is "STRIPE_FINANCES" | "EVENT_APPROVAL" | "HOTEL_MANAGEMENT" => Boolean(permission));
        for (const permission of needed) {
            const scoped = await checkEventAdminAuth(id, req.headers, permission, true);
            if (!scoped.authorized) return forbiddenResponse(scoped.error);
        }

        const { location, products, ...scalarFields } = validatedData;

        if (products) {
            const removedBookings = await prisma.product.findMany({
                where: { eventId: id, id: { notIn: products.flatMap(product => product.id ? [product.id] : []) },
                    OR: [{ registrationItems: { some: {} } }, { waitlistEntries: { some: {} } }] },
                select: { id: true },
            });
            if (removedBookings.length) return NextResponse.json({ error: "Booked or waitlisted products cannot be removed" }, { status: 409 });
        }

        const event = await prisma.event.update({
            where: { id },
            data: {
                ...scalarFields,
                stayPolicy: validatedData.stayPolicy as Prisma.InputJsonValue,
                customFields: validatedData.customFields as Prisma.InputJsonValue,
                schedule: validatedData.schedule as Prisma.InputJsonValue,
                // Handle location update
                ...(location && {
                    location: {
                        upsert: {
                            create: location,
                            update: location
                        }
                    }
                }),
                ...(products && {
                    products: {
                        deleteMany: { id: { notIn: products.flatMap(product => product.id ? [product.id] : []) } },
                        upsert: products.map(p => {
                            const data = { name: p.name, description: p.description, priceCents: eurosToCents(p.price), type: p.type, capacity: p.capacity, order: p.order, minOccupants: p.minOccupants, maxOccupants: p.maxOccupants };
                            return { where: { id: p.id || "" }, create: { ...data, ...(p.id ? { id: p.id } : {}) }, update: data };
                        })
                    }
                })
            },
            include: {
                location: true,
                products: {
                    orderBy: { createdAt: "asc" }
                }
            }
        });

        return NextResponse.json({ message: "Event updated successfully", event }, { status: 200 });

    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json({ error: error.issues }, { status: 422 });
        }
        if (typeof error === "object" && error && "code" in error && error.code === "P2003") {
            return NextResponse.json({ error: "Booked or waitlisted products cannot be removed" }, { status: 409 });
        }
        console.error("Error updating event:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

// DELETE /api/admin/event/[id] - Delete an event
export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const id = Number((await params).id);
        if (Number.isNaN(id)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

        const authResult = await checkEventAdminAuth(id, req.headers, undefined, true);
        if (!authResult.authorized) {
            return forbiddenResponse(authResult.error);
        }

        // Check if event has registrations
        const registrationCount = await prisma.registration.count({
            where: { eventId: id }
        });

        if (registrationCount > 0) {
            return NextResponse.json({ 
                error: "Cannot delete event with active registrations. Cancel them first or mark event as CANCELLED." 
            }, { status: 409 });
        }

        const deleted = await prisma.event.delete({
            where: { id }
        });

        // The event is gone either way; a storage hiccup only leaves files behind, so it is logged, not returned.
        await deleteEventMedia(id, deleted.imageUrl).catch(error => console.error(`Could not remove media of deleted event ${id}:`, error));

        return NextResponse.json({ message: "Event deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error deleting event:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
