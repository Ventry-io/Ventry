import { serverEnv } from "@/env/server";
import { type NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma/prisma";
import type Stripe from "stripe";
import { confirmPaymentFromIntent } from "@/lib/payments/confirm";
import { createNotification } from "@/lib/notifications";

export async function POST(req: NextRequest) {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");

  if (!sig || !serverEnv.STRIPE_WEBHOOK_SECRET) {
    return NextResponse.json({ error: "Missing signature or secret" }, { status: 400 });
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(body, sig, serverEnv.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    return NextResponse.json({ error: "Webhook Error" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "payment_intent.succeeded": {
        const intent = event.data.object as Stripe.PaymentIntent;
        const result = await confirmPaymentFromIntent(intent);
        // Rejected = stale/cheaper/foreign intent (#180). Ack so Stripe stops retrying; money needs a manual refund.
        if (result === "rejected") console.error(`Rejected payment_intent.succeeded ${intent.id}; review and refund.`);
        break;
      }
      case "payment_intent.payment_failed": {
        // The payment stays PENDING and a retry creates a new intent; delayed methods fail after the user has left.
        const intent = event.data.object as Stripe.PaymentIntent;
        const payment = await prisma.payment.findFirst({
          where: { stripePaymentIntentId: intent.id, paymentStatus: "PENDING" },
          select: { userId: true, registration: { select: { eventId: true } } },
        });
        if (payment) {
          await createNotification(payment.userId, "SYSTEM", "Payment failed", "Your payment did not go through. Open the event to try again.", `/events/${payment.registration.eventId}`);
        }
        break;
      }
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        if (charge.refunded && typeof charge.payment_intent === "string") {
          await prisma.payment.updateMany({
            where: { stripePaymentIntentId: charge.payment_intent, paymentStatus: "COMPLETED" },
            data: { paymentStatus: "REFUNDED" },
          });
        }
        break;
      }
      case "charge.dispute.created": {
        // Chargeback: the money is pulled back now, so the ticket stops scanning until an organizer re-confirms it.
        const dispute = event.data.object as Stripe.Dispute;
        console.error(`Stripe dispute ${dispute.id} opened; ticket blocked, review the registration.`);
        if (typeof dispute.payment_intent === "string") {
          await prisma.payment.updateMany({
            where: { stripePaymentIntentId: dispute.payment_intent, paymentStatus: "COMPLETED" },
            data: { paymentStatus: "REFUNDED" },
          });
        }
        break;
      }
      default:
        break;
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    console.error("Error processing webhook:", error);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
