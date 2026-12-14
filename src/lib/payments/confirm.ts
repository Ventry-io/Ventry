import type Stripe from "stripe";
import { prisma } from "@/lib/prisma/prisma";

/** Payment.amount is still a Float in EUR. ponytail: switch the column to integer cents and drop this rounding. */
export const toMinorUnits = (amount: number) => Math.round(amount * 100);

/** Rounds a summed amount to whole cents, so float drift never reaches the database. */
export const toMoney = (amount: number) => toMinorUnits(amount) / 100;

export type ConfirmResult = "confirmed" | "already_completed" | "rejected";

/**
 * The single place that turns a succeeded PaymentIntent into a paid registration (#180).
 * Metadata is only a hint: the intent must be the one stored on the payment, and it must have
 * collected exactly the amount and currency the payment still expects.
 */
export async function confirmPaymentFromIntent(intent: Stripe.PaymentIntent): Promise<ConfirmResult> {
  const paymentId = intent.metadata?.paymentId;
  if (intent.status !== "succeeded" || !paymentId) return "rejected";

  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { id: true, amount: true, currency: true, paymentStatus: true, stripePaymentIntentId: true, registrationId: true },
    });
    if (!payment || payment.stripePaymentIntentId !== intent.id) return "rejected";
    if (payment.paymentStatus === "COMPLETED") return "already_completed";
    if (
      payment.paymentStatus !== "PENDING" ||
      intent.amount_received !== toMinorUnits(payment.amount) ||
      intent.currency.toLowerCase() !== payment.currency.toLowerCase()
    ) return "rejected";

    // Conditional update: a concurrent change of amount or status makes this a no-op.
    const updated = await tx.payment.updateMany({
      where: { id: payment.id, paymentStatus: "PENDING", amount: payment.amount, stripePaymentIntentId: intent.id },
      data: { paymentStatus: "COMPLETED" },
    });
    if (updated.count !== 1) return "rejected";

    // A cancelled registration released its capacity; paying an old intent must not revive it.
    const registration = await tx.registration.updateMany({
      where: { id: payment.registrationId, status: { in: ["PENDING", "APPROVED", "CONFIRMED"] } },
      data: { status: "CONFIRMED" },
    });
    if (registration.count !== 1) console.error(`Payment ${payment.id} completed for an inactive registration; refund manually.`);
    return "confirmed";
  });
}
