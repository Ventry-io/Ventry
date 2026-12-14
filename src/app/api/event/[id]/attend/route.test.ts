import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@/generated/prisma";

vi.mock("@/lib/prisma/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    event: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
    $queryRawUnsafe: vi.fn(),
  },
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: vi.fn(),
}));

vi.mock("@/lib/redis", () => ({
  decrementProductStock: vi.fn(),
  getOrInitProductStock: vi.fn(),
  incrementProductStock: vi.fn(),
}));

vi.mock("@/lib/events/registration-capacity", () => ({
  countActiveRegistrations: vi.fn(),
  releaseExpiredPendingRegistrations: vi.fn(),
}));

vi.mock("@/lib/events/accommodation", () => ({
  findHotelByRoomProductId: vi.fn(() => null),
  normalizeStayPolicy: vi.fn(() => null),
  resolveStayFeeCents: vi.fn(() => 0),
}));

import { POST } from "./route";
import { findHotelByRoomProductId, resolveStayFeeCents } from "@/lib/events/accommodation";
import { decrementProductStock } from "@/lib/redis";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import {
  countActiveRegistrations,
  releaseExpiredPendingRegistrations,
} from "@/lib/events/registration-capacity";

const mockedGetSession = getSession as unknown as ReturnType<typeof vi.fn>;
const mockedFindEvent = prisma.event.findUnique as unknown as ReturnType<typeof vi.fn>;
const mockedTransaction = prisma.$transaction as unknown as ReturnType<typeof vi.fn>;
const mockedQueryRawUnsafe = prisma.$queryRawUnsafe as unknown as ReturnType<typeof vi.fn>;
const mockedCountActiveRegistrations = countActiveRegistrations as unknown as ReturnType<typeof vi.fn>;
const mockedReleaseExpiredPendingRegistrations =
  releaseExpiredPendingRegistrations as unknown as ReturnType<typeof vi.fn>;

function attendRequest(body: unknown) {
  return new NextRequest("http://localhost/api/event/7/attend", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

function eventFixture() {
  return {
    id: 7,
    name: "Furavia",
    status: "PUBLISHED",
    registrationOpensAt: null,
    paymentDeadline: null,
    requireApproval: false,
    maxRegistrations: null,
    stayPolicy: null,
    startDate: new Date(Date.now() + 30 * DAY_MS),
    endDate: new Date(Date.now() + 32 * DAY_MS),
    products: [
      {
        id: "ticket-basic",
        name: "Basic Ticket",
        description: null,
        type: "TICKET",
        capacity: null,
        allowWaitlist: false,
        soldCount: 0,
        priceCents: 0,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
  };
}

function transactionMock(registrationCreate: ReturnType<typeof vi.fn>) {
  return {
    registration: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: registrationCreate,
    },
    payment: {
      create: vi.fn(),
    },
    registrationItem: {
      create: vi.fn(),
    },
    waitlistEntry: {
      create: vi.fn(),
    },
    product: {
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  };
}

describe("POST /api/event/[id]/attend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ legalName: "Jane Doe", addressLine1: "Main St 1", addressCity: "Berlin", addressPostalCode: "10115", addressCountry: "DE" } as never);
    mockedFindEvent.mockResolvedValue(eventFixture());
    mockedCountActiveRegistrations.mockResolvedValue(0);
    mockedReleaseExpiredPendingRegistrations.mockResolvedValue(undefined);
    mockedQueryRawUnsafe.mockResolvedValue([{ setval: 42 }]);
  });

  it("rejects a missing billing address before reserving products, even with a check-in name", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ legalName: "Jane Doe" } as never);
    const response = await POST(attendRequest({ productIds: ["ticket-basic"] }), { params: Promise.resolve({ id: "7" }) });
    expect(response.status).toBe(422);
    expect(mockedFindEvent).not.toHaveBeenCalled();
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it("requires check-in identity before reserving products", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ legalName: " " } as never);
    const response = await POST(attendRequest({ productIds: ["ticket-basic"] }), { params: Promise.resolve({ id: "7" }) });
    expect(response.status).toBe(422);
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it("refuses registration once the event has ended", async () => {
    mockedFindEvent.mockResolvedValue({ ...eventFixture(), startDate: new Date(Date.now() - 3 * DAY_MS), endDate: new Date(Date.now() - DAY_MS) });
    const response = await POST(attendRequest({ productIds: ["ticket-basic"] }), { params: Promise.resolve({ id: "7" }) });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "This event has already ended" });
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it.each([{ productIds: "ticket-basic" }, { productIds: [42] }, { productId: {} }, null])("answers 400 to the malformed body %j", async (body) => {
    const response = await POST(attendRequest(body), { params: Promise.resolve({ id: "7" }) });
    expect(response.status).toBe(400);
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it("answers 409 to a second registration and never echoes internal errors", async () => {
    const existing = { id: "reg-1", status: "CONFIRMED", payments: [] };
    mockedTransaction.mockImplementationOnce(async (callback: (tx: ReturnType<typeof transactionMock>) => unknown) =>
      callback({ ...transactionMock(vi.fn()), registration: { findUnique: vi.fn().mockResolvedValue(existing), create: vi.fn() } }),
    );
    const duplicate = await POST(attendRequest({ productIds: ["ticket-basic"] }), { params: Promise.resolve({ id: "7" }) });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: "Already registered for this event" });

    mockedTransaction.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    const failure = await POST(attendRequest({ productIds: ["ticket-basic"] }), { params: Promise.resolve({ id: "7" }) });
    expect(failure.status).toBe(500);
    expect(await failure.json()).toEqual({ error: "Internal Server Error" });
  });

  it("resyncs the ticketId sequence and retries once when autoincrement is behind", async () => {
    const ticketIdError = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`"ticketId"`)',
      {
        code: "P2002",
        clientVersion: "test",
        meta: {},
      },
    );

    mockedTransaction
      .mockImplementationOnce(async (callback: (tx: ReturnType<typeof transactionMock>) => unknown) =>
        callback(transactionMock(vi.fn().mockRejectedValue(ticketIdError))),
      )
      .mockImplementationOnce(async (callback: (tx: ReturnType<typeof transactionMock>) => unknown) =>
        callback(transactionMock(vi.fn().mockResolvedValue({ id: "reg-1", status: "PENDING" }))),
      );

    const response = await POST(
      attendRequest({ productIds: ["ticket-basic"], preferences: {} }),
      { params: Promise.resolve({ id: "7" }) },
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      message: "Registration successful",
      registrationId: "reg-1",
      awaitingApproval: false,
      status: "CONFIRMED", // free ticket, no approval: confirmed at once
      confirmedProducts: ["ticket-basic"],
      waitlistedProducts: [],
    });
    expect(mockedQueryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining("setval"));
    expect(mockedTransaction).toHaveBeenCalledTimes(2);
  });
  it("charges no stay fee for a room that is only waitlisted", async () => {
    const base = eventFixture();
    mockedFindEvent.mockResolvedValue({
      ...base,
      products: [
        { ...base.products[0], priceCents: 1000 },
        { ...base.products[0], id: "room", name: "Room", type: "ACCOMMODATION", capacity: 1, allowWaitlist: true, priceCents: 8000 },
      ],
    });
    vi.mocked(decrementProductStock).mockImplementation(async (id: string) => id !== "room");
    vi.mocked(findHotelByRoomProductId).mockReturnValue({ stayPolicy: { earlyArrival: { enabled: true }, lateDeparture: { enabled: false } } } as never);
    vi.mocked(resolveStayFeeCents).mockReturnValue(8000);
    const tx = transactionMock(vi.fn().mockResolvedValue({ id: "reg-1", status: "PENDING" }));
    mockedTransaction.mockImplementationOnce(async (callback: (t: typeof tx) => unknown) => callback(tx));

    const response = await POST(
      attendRequest({ productIds: ["ticket-basic", "room"], preferences: { earlyArrival: true } }),
      { params: Promise.resolve({ id: "7" }) },
    );

    expect(response.status).toBe(201);
    expect(tx.payment.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amountCents: 1000 }) }));
    expect(tx.registration.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ stayFeeCents: 0 }) }));
  });
});
