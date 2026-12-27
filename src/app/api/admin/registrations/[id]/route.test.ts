import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { registration: { findUnique: vi.fn() }, event: { findFirst: vi.fn() }, $transaction: vi.fn() },
}));
vi.mock("@/lib/auth/admin", () => ({
  checkAdminAuth: vi.fn(async () => ({ authorized: true, adminId: "admin-1" })),
  adminEventFilter: vi.fn(async () => ({})),
  checkEventAdminAuth: vi.fn(),
  forbiddenResponse: (error?: string) => NextResponse.json({ error }, { status: 403 }),
}));
vi.mock("@/generated/prisma", () => ({ NotificationType: {} }));
vi.mock("@/lib/helpers/html", () => ({ renderComponentToHTML: vi.fn() }));
vi.mock("@/components/emails/RegistrationUpdateMail", () => ({ default: () => null }));
vi.mock("@/lib/mail", () => ({ sendMail: vi.fn() }));
vi.mock("@/lib/notification-preferences", () => ({ allowsEventEmail: vi.fn() }));
vi.mock("@/lib/events/registration-capacity", () => ({ cancelRegistrationAndReleaseCapacity: vi.fn(), syncReleasedProductStocks: vi.fn() }));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("@/lib/rooms/common", () => ({ sendNotices: vi.fn() }));

import { PATCH } from "./route";
import { checkEventAdminAuth } from "@/lib/auth/admin";
import { prisma } from "@/lib/prisma/prisma";

const auth = vi.mocked(checkEventAdminAuth);
const patch = (body: unknown) =>
  PATCH(new NextRequest("http://localhost/api/admin/registrations/reg-1", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "reg-1" }),
  });

describe("PATCH /api/admin/registrations/[id] permission scopes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.registration.findUnique).mockResolvedValue({
      id: "reg-1", eventId: 6, status: "PENDING", preferences: {}, payments: [],
      event: { products: [], requireApproval: true },
      registrationItems: [{ productId: "ticket-a", product: { type: "TICKET" } }],
    } as never);
    vi.mocked(prisma.event.findFirst).mockResolvedValue({ id: 6 } as never);
    // A WRITE member with no extra permissions.
    auth.mockImplementation(async (_eventId, permission) =>
      permission ? { authorized: false, error: `${permission} required` } : { authorized: true }) as never;
  });

  it.each(["APPROVED", "CONFIRMED"])("needs EVENT_APPROVAL to set %s", async (status) => {
    const res = await patch({ status });
    expect(res.status).toBe(403);
    expect(auth).toHaveBeenCalledWith(6, "EVENT_APPROVAL", expect.anything());
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("needs STRIPE_FINANCES to change the ticket", async () => {
    const res = await patch({ preferences: { productId: "ticket-cheap" } });
    expect(res.status).toBe(403);
    expect(auth).toHaveBeenCalledWith(6, "STRIPE_FINANCES", expect.anything(), true);
  });

  it("needs HOTEL_MANAGEMENT to add free extra nights", async () => {
    const res = await patch({ preferences: { productId: "ticket-a", earlyArrival: true, lateDeparture: true } });
    expect(res.status).toBe(403);
    expect(auth).toHaveBeenCalledWith(6, "HOTEL_MANAGEMENT", expect.anything(), true);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed preferences and oversized custom field data", async () => {
    expect((await patch({ preferences: { productId: 42 } })).status).toBe(400);
    expect((await patch({ customFieldData: { x: "a".repeat(30_000) } })).status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([13.5, -1, 100_000_000, "3500"])("rejects the payment amount %j", async (paymentAmountCents) => {
    expect((await patch({ paymentAmountCents })).status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("does not ask an approver for finance or hotel rights when the form echoes unchanged values", async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValueOnce({
      id: "reg-1", eventId: 6, status: "PENDING", preferences: {}, payments: [],
      event: { products: [], requireApproval: true },
      registrationItems: [{ productId: "ticket-a", product: { type: "TICKET" } }, { productId: "room-1", product: { type: "ACCOMMODATION" } }],
    } as never).mockResolvedValueOnce({
      id: "reg-1", eventId: 6, status: "WAITLISTED", preferences: { productId: "ticket-b" }, payments: [],
      event: { products: [], requireApproval: true }, registrationItems: [],
    } as never);
    auth.mockImplementation(async (_eventId, permission) =>
      !permission || permission === "EVENT_APPROVAL" ? { authorized: true } : { authorized: false, error: `${permission} required` }) as never;
    vi.mocked(prisma.$transaction).mockRejectedValue(new Error("stop after permission checks"));
    await patch({ status: "APPROVED", preferences: { productId: "ticket-a", accommodationId: "room-1" } });
    await patch({ status: "APPROVED", preferences: { productId: "ticket-b" } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(auth).not.toHaveBeenCalledWith(6, "STRIPE_FINANCES", expect.anything(), true);
    expect(auth).not.toHaveBeenCalledWith(6, "HOTEL_MANAGEMENT", expect.anything(), true);
  });

  it("rejects unknown statuses", async () => {
    expect((await patch({ status: "VIP" })).status).toBe(400);
  });
});
