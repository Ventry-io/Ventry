import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { z } from "zod";

vi.mock("@/types/schemas/event/admin", () => ({
    adminUpdateEventSchema: {
        parse: vi.fn()
    }
}));

vi.mock("@/lib/prisma/prisma", () => ({
    prisma: {
        event: {
            findUnique: vi.fn(),
            update: vi.fn(),
            delete: vi.fn()
        },
        product: { findMany: vi.fn() },
        registration: {
            count: vi.fn()
        }
    }
}));

vi.mock("@/lib/auth/admin", () => ({
    forbiddenResponse: vi.fn((error?: string) =>
        new Response(JSON.stringify({ error: error ?? "Forbidden" }), {
            status: 403,
            headers: {
                "content-type": "application/json"
            }
        })
    )
}));

vi.mock("@/lib/supabase", () => ({ deleteEventMedia: vi.fn() }));

vi.mock("@/lib/auth/event-admin", () => ({
    checkEventAdminAuth: vi.fn()
}));

import * as adminRoute from "@/app/api/admin/event/[id]/route";
import { prisma } from "@/lib/prisma/prisma";
import { forbiddenResponse } from "@/lib/auth/admin";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { adminUpdateEventSchema } from "@/types/schemas/event/admin";
import { deleteEventMedia } from "@/lib/supabase";

const mockedCheckEventAdminAuth = checkEventAdminAuth as unknown as ReturnType<typeof vi.fn>;
const mockedForbiddenResponse = forbiddenResponse as unknown as ReturnType<typeof vi.fn>;
const mockedFindUnique = prisma.event.findUnique as unknown as ReturnType<typeof vi.fn>;
const mockedUpdate = prisma.event.update as unknown as ReturnType<typeof vi.fn>;
const mockedDelete = prisma.event.delete as unknown as ReturnType<typeof vi.fn>;
const mockedRegistrationCount = prisma.registration.count as unknown as ReturnType<typeof vi.fn>;
const mockedUpdateParse = adminUpdateEventSchema.parse as unknown as ReturnType<typeof vi.fn>;

function getRequest(url: string) {
    return new NextRequest(url, { method: "GET" });
}

function patchRequest(url: string, body: unknown) {
    return new NextRequest(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
    });
}

function deleteRequest(url: string) {
    return new NextRequest(url, { method: "DELETE" });
}

describe("App Router: /api/admin/event/[id]", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockedCheckEventAdminAuth.mockResolvedValue({ authorized: true });
        vi.mocked(prisma.product.findMany).mockResolvedValue([]);
        mockedFindUnique.mockResolvedValue({ requireApproval: true, stayPolicy: {}, products: [{ id: "p1", priceCents: 5000, capacity: 10, type: "TICKET" }] });
    });

    describe("GET", () => {
        it("returns 403 for unauthorized admins", async () => {
            mockedCheckEventAdminAuth.mockResolvedValue({ authorized: false, error: "Forbidden" });

            const response = await adminRoute.GET(
                getRequest("http://localhost/api/admin/event/7"),
                { params: Promise.resolve({ id: "7" }) }
            );

            expect(response.status).toBe(403);
            expect(mockedForbiddenResponse).toHaveBeenCalledWith("Forbidden");
        });

        it("returns 200 with the event", async () => {
            mockedFindUnique.mockResolvedValue({
                id: 7,
                name: "Furavia",
                location: null,
                products: [],
                _count: { registrations: 3 }
            });

            const response = await adminRoute.GET(
                getRequest("http://localhost/api/admin/event/7"),
                { params: Promise.resolve({ id: "7" }) }
            );

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({
                event: {
                    id: 7,
                    name: "Furavia",
                    location: null,
                    products: [],
                    _count: { registrations: 3 }
                }
            });
            expect(mockedFindUnique).toHaveBeenCalled();
        });
    });

    describe("PATCH", () => {
        it("does not write schema defaults for fields the client did not send", async () => {
            mockedUpdateParse.mockReturnValue({ name: "Renamed", requireApproval: false, scanOnce: true, products: [], customFields: [] });
            mockedUpdate.mockResolvedValue({ id: 7 });
            const response = await adminRoute.PATCH(patchRequest("http://localhost/api/admin/event/7", { name: "Renamed" }), { params: Promise.resolve({ id: "7" }) });
            expect(response.status).toBe(200);
            const data = mockedUpdate.mock.calls[0][0].data;
            expect(data.name).toBe("Renamed");
            expect(data).not.toHaveProperty("requireApproval");
            expect(data).not.toHaveProperty("scanOnce");
            expect(data).not.toHaveProperty("products");
        });

        it("403s a member without EVENT_APPROVAL who turns approval off", async () => {
            mockedUpdateParse.mockReturnValue({ requireApproval: false });
            mockedCheckEventAdminAuth.mockImplementation(async (_id, _h, permission) =>
                permission === "EVENT_APPROVAL" ? { authorized: false, error: "Insufficient organization permissions" } : { authorized: true });
            const response = await adminRoute.PATCH(patchRequest("http://localhost/api/admin/event/7", { requireApproval: false }), { params: Promise.resolve({ id: "7" }) });
            expect(response.status).toBe(403);
            expect(mockedUpdate).not.toHaveBeenCalled();
        });

        it("403s a member without STRIPE_FINANCES who changes a price", async () => {
            mockedUpdateParse.mockReturnValue({ products: [{ id: "p1", price: 0, capacity: 10 }] });
            mockedCheckEventAdminAuth.mockImplementation(async (_id, _h, permission) =>
                permission === "STRIPE_FINANCES" ? { authorized: false, error: "Insufficient organization permissions" } : { authorized: true });
            const response = await adminRoute.PATCH(patchRequest("http://localhost/api/admin/event/7", { products: [{ id: "p1", price: 0, capacity: 10 }] }), { params: Promise.resolve({ id: "7" }) });
            expect(response.status).toBe(403);
            expect(mockedUpdate).not.toHaveBeenCalled();
        });

        it("403s a member without STRIPE_FINANCES who adds a free ticket or removes a product", async () => {
            mockedCheckEventAdminAuth.mockImplementation(async (_id, _h, permission) =>
                permission === "STRIPE_FINANCES" ? { authorized: false, error: "Insufficient organization permissions" } : { authorized: true });
            for (const products of [
                [{ id: "p1", price: 50, capacity: 10, type: "TICKET" }, { name: "Free", price: 0, type: "TICKET", capacity: 5 }],
                [],
            ]) {
                mockedUpdateParse.mockReturnValue({ products });
                const response = await adminRoute.PATCH(patchRequest("http://localhost/api/admin/event/7", { products }), { params: Promise.resolve({ id: "7" }) });
                expect(response.status).toBe(403);
            }
            expect(mockedUpdate).not.toHaveBeenCalled();
        });

        it("does not ask for HOTEL_MANAGEMENT when the stay policy is sent back unchanged", async () => {
            const hotel = (date: (iso: string) => unknown) => ({
                version: 2, mainLocationIsAccommodation: true, allowOverflowHotels: false, samePolicyAcrossHotels: false,
                hotels: [{ id: "h1", name: "Hotel", isPrimary: true, roomTypeProductIds: ["room"], stayPolicy: {
                    main: { checkIn: date("2026-05-01T00:00:00.000Z"), checkOut: date("2026-05-03T00:00:00.000Z") },
                    earlyArrival: { enabled: false, pricingMode: "AUTO" }, lateDeparture: { enabled: false, pricingMode: "AUTO" },
                } }],
            });
            mockedFindUnique.mockResolvedValue({ requireApproval: true, stayPolicy: hotel((iso) => iso), products: [] });
            mockedUpdateParse.mockReturnValue({ description: "New", stayPolicy: hotel((iso) => new Date(iso)) });
            mockedUpdate.mockResolvedValue({ id: 7 });
            const response = await adminRoute.PATCH(patchRequest("http://localhost/api/admin/event/7", { description: "New", stayPolicy: {} }), { params: Promise.resolve({ id: "7" }) });
            expect(response.status).toBe(200);
            expect(mockedCheckEventAdminAuth).not.toHaveBeenCalledWith(7, expect.anything(), "HOTEL_MANAGEMENT", true);
        });

        it("keeps booked products when a submitted layout omits them", async () => {
            mockedUpdateParse.mockReturnValue({ products: [] });
            vi.mocked(prisma.product.findMany).mockResolvedValue([{ id: "booked" }] as never);
            const response = await adminRoute.PATCH(patchRequest("http://localhost/api/admin/event/7", { products: [] }), { params: Promise.resolve({ id: "7" }) });
            expect(response.status).toBe(409);
            expect(mockedUpdate).not.toHaveBeenCalled();
        });

        it("returns 200 and updates the event", async () => {
            const input = {
                name: "Updated Event",
                description: "Desc",
                startDate: "2026-05-01T10:00:00.000Z",
                endDate: "2026-05-02T10:00:00.000Z",
                stayPolicy: {},
                customFields: [],
                schedule: [],
                scanOnce: true,
                location: {
                    name: "Venue",
                    address: "Street 1",
                    city: "Town",
                    state: "State",
                    country: "Germany",
                    postalCode: "12345"
                },
                products: [
                    {
                        id: "ticket-basic",
                        name: "Basic",
                        description: "Basic ticket",
                        price: 100,
                        type: "TICKET",
                        capacity: 50
                    },
                    {
                        id: "shirt",
                        name: "T-Shirt",
                        description: "Merch addon",
                        price: 25,
                        type: "ADDON",
                        capacity: 100
                    },
                    {
                        id: "room-standard",
                        name: "Standard Room",
                        description: "Hotel room",
                        price: 199,
                        type: "ACCOMMODATION",
                        capacity: 20
                    }
                ]
            };

            mockedUpdateParse.mockReturnValue(input);
            mockedUpdate.mockResolvedValue({ id: 7, name: "Updated Event" });

            const response = await adminRoute.PATCH(
                patchRequest("http://localhost/api/admin/event/7", input),
                { params: Promise.resolve({ id: "7" }) }
            );

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({
                message: "Event updated successfully",
                event: { id: 7, name: "Updated Event" }
            });
            expect(mockedUpdateParse).toHaveBeenCalledWith(input);
            expect(mockedUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: 7 },
                    data: expect.objectContaining({
                        name: "Updated Event",
                        scanOnce: true,
                        location: {
                            upsert: {
                                create: input.location,
                                update: input.location
                            }
                        },
                        products: {
                            deleteMany: { id: { notIn: ["ticket-basic", "shirt", "room-standard"] } },
                            upsert: input.products.map(product => {
                                const { id, price, ...rest } = product;
                                const data = { ...rest, priceCents: price * 100 };
                                return { where: { id }, create: { ...data, id }, update: data };
                            }),
                        }
                    })
                })
            );
        });

        it("returns 422 for schema errors", async () => {
            const zerr = new z.ZodError([
                {
                    code: "invalid_type",
                    expected: "string",
                    path: ["name"],
                    message: "Required",
                    input: undefined
                }
            ]);
            mockedUpdateParse.mockImplementation(() => {
                throw zerr;
            });

            const response = await adminRoute.PATCH(
                patchRequest("http://localhost/api/admin/event/7", {}),
                { params: Promise.resolve({ id: "7" }) }
            );

            expect(response.status).toBe(422);
            expect(await response.json()).toEqual({ error: zerr.issues });
            expect(mockedUpdate).not.toHaveBeenCalled();
        });
    });

    describe("DELETE", () => {
        it("returns 409 when registrations exist", async () => {
            mockedRegistrationCount.mockResolvedValue(2);

            const response = await adminRoute.DELETE(
                deleteRequest("http://localhost/api/admin/event/7"),
                { params: Promise.resolve({ id: "7" }) }
            );

            expect(response.status).toBe(409);
            expect(mockedDelete).not.toHaveBeenCalled();
            expect(deleteEventMedia).not.toHaveBeenCalled();
        });

        it("still reports success when removing the stored files fails", async () => {
            mockedRegistrationCount.mockResolvedValue(0);
            mockedDelete.mockResolvedValue({ id: 7, imageUrl: null });
            vi.mocked(deleteEventMedia).mockRejectedValueOnce(new Error("storage down"));
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

            const response = await adminRoute.DELETE(deleteRequest("http://localhost/api/admin/event/7"), { params: Promise.resolve({ id: "7" }) });

            expect(response.status).toBe(200);
            expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("event 7"), expect.any(Error));
            consoleError.mockRestore();
        });

        it("returns 200 and deletes when no registrations exist", async () => {
            mockedRegistrationCount.mockResolvedValue(0);
            mockedDelete.mockResolvedValue({ id: 7, imageUrl: "https://abc.supabase.co/banner.jpg" });
            vi.mocked(deleteEventMedia).mockResolvedValue(3);

            const response = await adminRoute.DELETE(
                deleteRequest("http://localhost/api/admin/event/7"),
                { params: Promise.resolve({ id: "7" }) }
            );

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ message: "Event deleted successfully" });
            expect(mockedDelete).toHaveBeenCalledWith({ where: { id: 7 } });
            expect(deleteEventMedia).toHaveBeenCalledWith(7, "https://abc.supabase.co/banner.jpg");
        });
    });
});
