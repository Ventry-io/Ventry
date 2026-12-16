import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/stripe", () => ({
  stripe: {
    webhooks: {
      constructEvent: vi.fn(),
    },
  },
}));

vi.mock("@/lib/prisma/prisma", () => {
  const prisma = {
    payment: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    registration: { updateMany: vi.fn() },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));
  return { prisma };
});

vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }));

import * as stripeWebhookRoute from "@/app/api/webhooks/stripe/route";
import { prisma } from "@/lib/prisma/prisma";
import { stripe } from "@/lib/stripe";
import { createNotification } from "@/lib/notifications";

const mockedConstructEvent = stripe.webhooks.constructEvent as unknown as ReturnType<typeof vi.fn>;
const mockedFindPayment = prisma.payment.findUnique as unknown as ReturnType<typeof vi.fn>;
const mockedUpdatePayment = prisma.payment.updateMany as unknown as ReturnType<typeof vi.fn>;
const mockedUpdateRegistration = prisma.registration.updateMany as unknown as ReturnType<typeof vi.fn>;

const storedPayment = { id: "payment-1", amountCents: 144000, currency: "EUR", paymentStatus: "PENDING", stripePaymentIntentId: "pi_current", registrationId: "registration-1" };
const intent = (overrides: Record<string, unknown> = {}) => ({
  id: "pi_current", status: "succeeded", amount_received: 144000, currency: "eur",
  metadata: { paymentId: "payment-1", registrationId: "registration-1" }, ...overrides,
});
const post = () => stripeWebhookRoute.POST(new NextRequest("http://localhost/api/webhooks/stripe", {
  method: "POST", headers: { "stripe-signature": "t=123,v1=signature" }, body: JSON.stringify({ id: "evt_123" }),
}));

const originalWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

describe("App Router: /api/webhooks/stripe", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFindPayment.mockResolvedValue(storedPayment);
    mockedUpdatePayment.mockResolvedValue({ count: 1 });
    mockedUpdateRegistration.mockResolvedValue({ count: 1 });
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  });

  afterEach(() => {
    process.env.STRIPE_WEBHOOK_SECRET = originalWebhookSecret;
  });

  it("blocks the ticket when a chargeback is opened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockedConstructEvent.mockReturnValue({ type: "charge.dispute.created", data: { object: { id: "dp_1", payment_intent: "pi_current" } } });
    expect((await post()).status).toBe(200);
    expect(mockedUpdatePayment).toHaveBeenCalledWith({
      where: { stripePaymentIntentId: "pi_current", paymentStatus: "COMPLETED" },
      data: { paymentStatus: "REFUNDED" },
    });
  });

  it("returns 400 when the signature or webhook secret is missing", async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;

    const response = await stripeWebhookRoute.POST(
      new NextRequest("http://localhost/api/webhooks/stripe", {
        method: "POST",
        body: "{}",
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Missing signature or secret" });
  });

  it("returns 400 when Stripe signature verification fails", async () => {
    mockedConstructEvent.mockImplementation(() => {
      throw new Error("bad signature");
    });

    const response = await stripeWebhookRoute.POST(
      new NextRequest("http://localhost/api/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "t=123,v1=signature" },
        body: "{}",
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Webhook Error" });
  });

  it("confirms only the stored intent with the full amount", async () => {
    mockedConstructEvent.mockReturnValue({ type: "payment_intent.succeeded", data: { object: intent() } });

    const response = await post();

    expect(response.status).toBe(200);
    expect(mockedUpdatePayment).toHaveBeenCalledWith({
      where: { id: "payment-1", paymentStatus: "PENDING", amountCents: 144000, stripePaymentIntentId: "pi_current" },
      data: { paymentStatus: "COMPLETED", stripePaymentIntentId: "pi_current" },
    });
    expect(mockedUpdateRegistration).toHaveBeenCalledWith({
      where: { id: "registration-1", status: { in: ["PENDING", "APPROVED", "CONFIRMED"] } },
      data: { status: "CONFIRMED" },
    });
  });

  it.each([
    ["a stale intent for a cheaper selection", intent({ amount_received: 500 })],
    ["an intent that is not stored on the payment", intent({ id: "pi_other" })],
    ["another currency", intent({ currency: "usd" })],
  ])("rejects %s (#180)", async (_label, object) => {
    mockedConstructEvent.mockReturnValue({ type: "payment_intent.succeeded", data: { object } });

    expect((await post()).status).toBe(200);
    expect(mockedUpdatePayment).not.toHaveBeenCalled();
    expect(mockedUpdateRegistration).not.toHaveBeenCalled();
  });

  it("tells the user when the stored intent fails and leaves the payment pending", async () => {
    vi.mocked(prisma.payment.findFirst).mockResolvedValueOnce({ userId: "user-1", registration: { eventId: 42 } } as never);
    mockedConstructEvent.mockReturnValue({ type: "payment_intent.payment_failed", data: { object: intent({ status: "requires_payment_method" }) } });

    expect((await post()).status).toBe(200);
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { stripePaymentIntentId: "pi_current", paymentStatus: "PENDING" } }));
    expect(createNotification).toHaveBeenCalledWith("user-1", "SYSTEM", "Payment failed", expect.any(String), "/events/42");
    expect(mockedUpdatePayment).not.toHaveBeenCalled();
  });

  it("never revives a payment that is not pending", async () => {
    mockedFindPayment.mockResolvedValue({ ...storedPayment, paymentStatus: "FAILED" });
    mockedConstructEvent.mockReturnValue({ type: "payment_intent.succeeded", data: { object: intent() } });

    await post();
    expect(mockedUpdatePayment).not.toHaveBeenCalled();
  });
});
