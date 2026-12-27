import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const tx = {
  payment: { findUnique: vi.fn(), updateMany: vi.fn() },
  registration: { updateMany: vi.fn() },
};
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) },
}));

import { confirmPaymentFromIntent } from "@/lib/payments/confirm";

const intent = (id = "pi_1", amount = 5000) =>
  ({ id, status: "succeeded", amount_received: amount, currency: "eur", metadata: { paymentId: "pay-1" } }) as unknown as Stripe.PaymentIntent;
const payment = (stripePaymentIntentId: string | null) => ({
  id: "pay-1", amountCents: 5000, currency: "EUR", paymentStatus: "PENDING", stripePaymentIntentId, registrationId: "reg-1",
});

describe("confirmPaymentFromIntent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    tx.registration.updateMany.mockResolvedValue({ count: 1 });
  });

  it("rejects an intent that is not the stored one", async () => {
    tx.payment.findUnique.mockResolvedValue(payment("pi_other"));
    expect(await confirmPaymentFromIntent(intent())).toBe("rejected");
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
  });

  it("accepts an intent for a payment opened before ids were stored and saves its id", async () => {
    tx.payment.findUnique.mockResolvedValue(payment(null));
    expect(await confirmPaymentFromIntent(intent())).toBe("confirmed");
    expect(tx.payment.updateMany).toHaveBeenCalledWith({
      where: { id: "pay-1", paymentStatus: "PENDING", amountCents: 5000, stripePaymentIntentId: null },
      data: { paymentStatus: "COMPLETED", stripePaymentIntentId: "pi_1" },
    });
  });

  it("still checks the amount for such a payment", async () => {
    tx.payment.findUnique.mockResolvedValue(payment(null));
    expect(await confirmPaymentFromIntent(intent("pi_1", 100))).toBe("rejected");
  });
});
