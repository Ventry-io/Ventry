import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/session", () => ({
  getSession: vi.fn(),
}));

vi.mock("@/lib/prisma/prisma", () => ({
  prisma: {
    payment: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/stripe", () => ({
  stripe: {
    paymentIntents: {
      create: vi.fn(),
      retrieve: vi.fn(),
      search: vi.fn(),
      cancel: vi.fn().mockResolvedValue({}),
    },
  },
  calculatePlatformFeeAmount: (amountInCents: number) => {
    const feePercent = Number(process.env.PLATFORM_FEE_PERCENT) || 0;
    if (feePercent <= 0) return 0;
    return Math.floor((amountInCents * feePercent) / 100);
  },
}));

vi.mock("@/lib/payments/confirm", () => ({ confirmPaymentFromIntent: vi.fn() }));

vi.mock("@/lib/billing/platformFee", () => ({
  shouldApplyPlatformFeeForEvent: vi.fn(),
}));

import * as createIntentRoute from "@/app/api/payment/create-intent/route";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import { stripe } from "@/lib/stripe";
import { shouldApplyPlatformFeeForEvent } from "@/lib/billing/platformFee";
import { confirmPaymentFromIntent } from "@/lib/payments/confirm";

const mockedGetSession = getSession as unknown as ReturnType<typeof vi.fn>;
const mockedFindPayment = prisma.payment.findUnique as unknown as ReturnType<typeof vi.fn>;
const mockedCreateIntent = stripe.paymentIntents.create as unknown as ReturnType<typeof vi.fn>;
const mockedShouldApplyFee = shouldApplyPlatformFeeForEvent as unknown as ReturnType<typeof vi.fn>;
const mockedRetrieve = stripe.paymentIntents.retrieve as unknown as ReturnType<typeof vi.fn>;
const mockedUpdateMany = prisma.payment.updateMany as unknown as ReturnType<typeof vi.fn>;
const mockedSearch = stripe.paymentIntents.search as unknown as ReturnType<typeof vi.fn>;

const pendingPayment = {
  id: "payment-1", amountCents: 4999, paymentStatus: "PENDING", stripePaymentIntentId: "pi_old", currency: "EUR",
  registrationId: "registration-1", userId: "user-1", registration: { eventId: 7, event: { owner: null } },
};
const post = () => createIntentRoute.POST(new NextRequest("http://localhost/api/payment/create-intent", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paymentId: "payment-1" }),
}));

describe("App Router: /api/payment/create-intent", () => {
  const originalFeePercent = process.env.PLATFORM_FEE_PERCENT;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.PLATFORM_FEE_PERCENT;
    mockedShouldApplyFee.mockResolvedValue(true);
    (stripe.paymentIntents.cancel as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
    mockedRetrieve.mockResolvedValue({ id: "pi_old", status: "requires_payment_method" });
    mockedUpdateMany.mockResolvedValue({ count: 1 });
    mockedSearch.mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    if (originalFeePercent === undefined) delete process.env.PLATFORM_FEE_PERCENT;
    else process.env.PLATFORM_FEE_PERCENT = originalFeePercent;
  });

  it("returns 401 when the user is not authenticated", async () => {
    mockedGetSession.mockResolvedValue(null);

    const response = await createIntentRoute.POST(
      new NextRequest("http://localhost/api/payment/create-intent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId: "payment-1" }),
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns 403 when the payment belongs to another user", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({
      id: "payment-1",
      userId: "user-2",
    });

    const response = await createIntentRoute.POST(
      new NextRequest("http://localhost/api/payment/create-intent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId: "payment-1" }),
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden" });
  });

  it("refuses to create an intent for a payment that is not pending", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({ id: "payment-1", userId: "user-1", paymentStatus: "COMPLETED", registration: { event: {} } });
    const response = await createIntentRoute.POST(new NextRequest("http://localhost/api/payment/create-intent", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paymentId: "payment-1" }),
    }));
    expect(response.status).toBe(409);
    expect(mockedCreateIntent).not.toHaveBeenCalled();
  });

  it("creates a payment intent and routes funds to the event owner when connected", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({
      id: "payment-1",
      amountCents: 4999,
      paymentStatus: "PENDING",
      stripePaymentIntentId: "pi_old",
      currency: "EUR",
      registrationId: "registration-1",
      userId: "user-1",
      registration: {
        eventId: 7,
        event: {
          owner: {
            stripeConnectId: "acct_123",
          },
        },
      },
    });
    mockedCreateIntent.mockResolvedValue({ id: "pi_new", client_secret: "pi_secret_123" });

    const response = await createIntentRoute.POST(
      new NextRequest("http://localhost/api/payment/create-intent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId: "payment-1" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ clientSecret: "pi_secret_123" });
    // #180: the stale intent is cancelled and only the new one may complete this payment.
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_old");
    expect(mockedUpdateMany).toHaveBeenCalledWith({
      where: { id: "payment-1", paymentStatus: "PENDING", stripePaymentIntentId: "pi_old" },
      data: { stripePaymentIntentId: "pi_new" },
    });
    expect(mockedCreateIntent).toHaveBeenCalledWith({
      amount: 4999,
      currency: "eur",
      automatic_payment_methods: {
        enabled: true,
      },
      metadata: {
        paymentId: "payment-1",
        registrationId: "registration-1",
        eventId: "7",
        userId: "user-1",
      },
      transfer_data: {
        destination: "acct_123",
      },
      on_behalf_of: "acct_123",
    });
  });

  it("deducts the platform fee when PLATFORM_FEE_PERCENT is configured", async () => {
    process.env.PLATFORM_FEE_PERCENT = "2";
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({
      id: "payment-1",
      amountCents: 4999,
      paymentStatus: "PENDING",
      currency: "EUR",
      registrationId: "registration-1",
      userId: "user-1",
      registration: {
        eventId: 7,
        event: {
          owner: {
            stripeConnectId: "acct_123",
          },
        },
      },
    });
    mockedCreateIntent.mockResolvedValue({ client_secret: "pi_secret_123" });

    await createIntentRoute.POST(
      new NextRequest("http://localhost/api/payment/create-intent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId: "payment-1" }),
      }),
    );

    // 4999 cents * 2% = 99.98 -> rounds down to 99
    expect(mockedCreateIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 4999,
        application_fee_amount: 99,
        on_behalf_of: "acct_123",
      }),
    );
  });

  it("skips the platform fee while the event is under its free-ticket threshold", async () => {
    process.env.PLATFORM_FEE_PERCENT = "2";
    mockedShouldApplyFee.mockResolvedValue(false);
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({
      id: "payment-1",
      amountCents: 4999,
      paymentStatus: "PENDING",
      currency: "EUR",
      registrationId: "registration-1",
      userId: "user-1",
      registration: {
        eventId: 7,
        event: {
          owner: {
            stripeConnectId: "acct_123",
          },
        },
      },
    });
    mockedCreateIntent.mockResolvedValue({ client_secret: "pi_secret_123" });

    await createIntentRoute.POST(
      new NextRequest("http://localhost/api/payment/create-intent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId: "payment-1" }),
      }),
    );

    expect(mockedShouldApplyFee).toHaveBeenCalledWith(7);
    const callArgs = mockedCreateIntent.mock.calls[0][0];
    expect(callArgs.application_fee_amount).toBeUndefined();
  });
  it("confirms instead of replacing an earlier intent that already succeeded", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue(pendingPayment);
    const paid = { id: "pi_old", status: "succeeded" };
    mockedRetrieve.mockResolvedValue(paid);
    const response = await post();
    expect(response.status).toBe(409);
    expect(confirmPaymentFromIntent).toHaveBeenCalledWith(paid);
    expect(mockedCreateIntent).not.toHaveBeenCalled();
    expect(mockedUpdateMany).not.toHaveBeenCalled();
  });

  it("keeps a processing intent stored", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue(pendingPayment);
    mockedRetrieve.mockResolvedValue({ id: "pi_old", status: "processing" });
    expect((await post()).status).toBe(409);
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(mockedCreateIntent).not.toHaveBeenCalled();
  });

  it("stops when cancelling fails and the old intent is not cancelled", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue(pendingPayment);
    (stripe.paymentIntents.cancel as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("succeeded"));
    mockedRetrieve.mockResolvedValueOnce({ id: "pi_old", status: "requires_payment_method" }).mockResolvedValueOnce({ id: "pi_old", status: "succeeded" });
    expect((await post()).status).toBe(500);
    expect(mockedCreateIntent).not.toHaveBeenCalled();
  });

  it("cancels its own intent when a parallel request stored another one first", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue(pendingPayment);
    mockedCreateIntent.mockResolvedValue({ id: "pi_late", client_secret: "secret" });
    mockedUpdateMany.mockResolvedValue({ count: 0 });
    expect((await post()).status).toBe(409);
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_late");
  });
  it("finds and cancels intents of a payment opened before ids were stored", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({ ...pendingPayment, stripePaymentIntentId: null });
    mockedSearch.mockResolvedValue({ data: [{ id: "pi_legacy", status: "requires_payment_method" }, { id: "pi_gone", status: "canceled" }] });
    mockedCreateIntent.mockResolvedValue({ id: "pi_new", client_secret: "secret" });
    expect((await post()).status).toBe(200);
    expect(mockedSearch).toHaveBeenCalledWith(expect.objectContaining({ query: "metadata['paymentId']:'payment-1'" }));
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_legacy");
    expect(mockedUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ stripePaymentIntentId: null }) }));
  });

  it("confirms a legacy intent that was already paid instead of opening a new one", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mockedFindPayment.mockResolvedValue({ ...pendingPayment, stripePaymentIntentId: null });
    const paid = { id: "pi_legacy", status: "succeeded" };
    mockedSearch.mockResolvedValue({ data: [{ id: "pi_open", status: "requires_payment_method" }, paid] });
    expect((await post()).status).toBe(409);
    expect(confirmPaymentFromIntent).toHaveBeenCalledWith(paid);
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(mockedCreateIntent).not.toHaveBeenCalled();
  });
});
