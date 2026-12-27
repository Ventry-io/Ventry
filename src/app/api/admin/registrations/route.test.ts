import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const prismaMock = vi.hoisted(() => ({
    event: { findFirst: vi.fn() },
    registration: {
        findMany: vi.fn(),
    },
}));

vi.mock("@/lib/prisma/prisma", () => ({ prisma: prismaMock }));

vi.mock("@/lib/auth/admin", () => ({
    checkAdminAuth: vi.fn(),
    adminEventFilter: vi.fn(),
    forbiddenResponse: vi.fn((error?: string) =>
        new Response(JSON.stringify({ error: error ?? "Forbidden" }), {
            status: 403,
            headers: { "content-type": "application/json" },
        }),
    ),
}));

vi.mock("@/lib/next/prerender", () => ({
    rethrowIfExpectedPrerenderInterruption: vi.fn(),
}));

import { GET } from "./route";
import { checkAdminAuth, adminEventFilter } from "@/lib/auth/admin";

const mockedCheckAdminAuth = checkAdminAuth as unknown as ReturnType<typeof vi.fn>;
const mockedAdminEventFilter = adminEventFilter as unknown as ReturnType<typeof vi.fn>;

function getRequest(params: Record<string, string> = {}) {
    const url = new URL("http://localhost/api/admin/registrations");
    url.searchParams.set("eventId", "7");
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return new NextRequest(url);
}

const INDIVIDUAL_FILTER = { OR: [{ ownerId: "admin-individual" }] };
const ORG_FILTER = {
    OR: [
        { ownerId: "admin-org" },
        { organizationId: { in: ["org-1"] } },
    ],
};

describe("GET /api/admin/registrations — event scoping", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        prismaMock.registration.findMany.mockResolvedValue([]);
        prismaMock.event.findFirst.mockResolvedValue({ id: 7 });
    });

    it("returns 403 when not authorized", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: false, error: "Not authenticated" });

        const res = await GET(getRequest());

        expect(res.status).toBe(403);
        expect(prismaMock.registration.findMany).not.toHaveBeenCalled();
    });

    it("returns 403 when authorized but adminId missing", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: undefined });

        const res = await GET(getRequest());

        expect(res.status).toBe(403);
        expect(prismaMock.registration.findMany).not.toHaveBeenCalled();
    });

    it.each(["", "invalid", "-1", "1.5"])("rejects missing or invalid event context: %s", async eventId => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-individual" });
        const response = await GET(getRequest({ eventId }));
        expect(response.status).toBe(400);
        expect(prismaMock.registration.findMany).not.toHaveBeenCalled();
    });

    it("individual admin: findMany called with ownerId-only event filter", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-individual" });
        mockedAdminEventFilter.mockResolvedValue(INDIVIDUAL_FILTER);

        await GET(getRequest());

        expect(mockedAdminEventFilter).toHaveBeenCalledWith("admin-individual");
        expect(prismaMock.registration.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ event: INDIVIDUAL_FILTER }),
            }),
        );
    });

    it("org admin: findMany called with org-scoped event filter", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-org" });
        mockedAdminEventFilter.mockResolvedValue(ORG_FILTER);

        await GET(getRequest());

        expect(mockedAdminEventFilter).toHaveBeenCalledWith("admin-org");
        expect(prismaMock.registration.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ event: ORG_FILTER }),
            }),
        );
    });

    it("org admin with no matching events returns empty registrations", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-org" });
        mockedAdminEventFilter.mockResolvedValue(ORG_FILTER);
        prismaMock.registration.findMany.mockResolvedValue([]);

        const res = await GET(getRequest());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.registrations).toEqual([]);
    });

    it("returns registrations for events the admin owns", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-individual" });
        mockedAdminEventFilter.mockResolvedValue(INDIVIDUAL_FILTER);
        const mockRegs = [
            { id: "reg-1", user: { id: "user-1" }, event: { id: 7, name: "My Event", ownerId: "admin-individual" } },
            { id: "reg-2", user: { id: "user-2" }, event: { id: 7, name: "My Event", ownerId: "admin-individual" } },
        ];
        prismaMock.registration.findMany.mockResolvedValue(mockRegs);

        const res = await GET(getRequest());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.registrations).toHaveLength(2);
    });

    it("hides payment amounts and Stripe ids from members without STRIPE_FINANCES", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-org" });
        mockedAdminEventFilter.mockResolvedValue(ORG_FILTER);
        const payment = { id: "pay-1", paymentStatus: "PENDING", createdAt: "2026-01-01", amount: 50, stripePaymentIntentId: "pi_secret" };
        const event = (permissions: string[]) => ({ id: 7, name: "E", ownerId: "someone", organization: { ownerId: "someone", members: [{ accessLevel: "READ", permissions }] } });
        prismaMock.registration.findMany.mockResolvedValue([
            { id: "reg-1", user: { id: "u" }, payments: [payment], event: event([]) },
            { id: "reg-2", user: { id: "u" }, payments: [payment], event: event(["STRIPE_FINANCES"]) },
        ]);

        const { registrations } = await (await GET(getRequest())).json();
        expect(registrations[0].payments).toEqual([{ id: "pay-1", paymentStatus: "PENDING", createdAt: "2026-01-01" }]);
        expect(registrations[1].payments).toEqual([payment]);
    });

    it("eventId param is applied alongside event filter", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-individual" });
        mockedAdminEventFilter.mockResolvedValue(INDIVIDUAL_FILTER);

        await GET(getRequest({ eventId: "7" }));

        expect(prismaMock.registration.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    event: INDIVIDUAL_FILTER,
                    eventId: 7,
                }),
            }),
        );
    });

    it("rejects an event outside the admin's scope before reading registrations", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-individual" });
        mockedAdminEventFilter.mockResolvedValue(INDIVIDUAL_FILTER);
        prismaMock.event.findFirst.mockResolvedValue(null);
        const response = await GET(getRequest({ eventId: "8" }));
        expect(response.status).toBe(403);
        expect(prismaMock.event.findFirst).toHaveBeenCalledWith({ where: { AND: [INDIVIDUAL_FILTER, { id: 8 }] }, select: { id: true } });
        expect(prismaMock.registration.findMany).not.toHaveBeenCalled();
    });

    it("status param is applied alongside event filter", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-individual" });
        mockedAdminEventFilter.mockResolvedValue(INDIVIDUAL_FILTER);

        await GET(getRequest({ status: "CONFIRMED" }));

        expect(prismaMock.registration.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    event: INDIVIDUAL_FILTER,
                    status: "CONFIRMED",
                }),
            }),
        );
    });

    it("org admin does not receive registrations from individual admin's events", async () => {
        mockedCheckAdminAuth.mockResolvedValue({ authorized: true, adminId: "admin-org" });
        mockedAdminEventFilter.mockResolvedValue(ORG_FILTER);
        // Simulate DB returning empty (individual admin's events don't match org filter)
        prismaMock.registration.findMany.mockResolvedValue([]);

        const res = await GET(getRequest());
        const body = await res.json();

        expect(body.registrations).toEqual([]);
        // Critically: the where clause does NOT include individual admin's ownerId
        const whereArg = prismaMock.registration.findMany.mock.calls[0][0].where;
        expect(whereArg.event.OR[0]).toEqual({ ownerId: "admin-org" });
        expect(whereArg.event.OR[0]).not.toEqual({ ownerId: "admin-individual" });
    });
});
