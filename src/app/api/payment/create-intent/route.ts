import { type NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import { stripe, calculatePlatformFeeAmount } from "@/lib/stripe";
import { shouldApplyPlatformFeeForEvent } from "@/lib/billing/platformFee";
import { confirmPaymentFromIntent } from "@/lib/payments/confirm";

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { paymentId } = await req.json();

    if (!paymentId) {
      return NextResponse.json({ error: "Payment ID is required" }, { status: 400 });
    }

    // Fetch payment from DB
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        registration: {
          include: {
            event: {
              include: {
                owner: {
                  select: { stripeConnectId: true }
                }
              }
            }
          }
        }
      }
    });

    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    // Verify ownership
    if (payment.userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (payment.paymentStatus !== "PENDING") {
      return NextResponse.json({ error: "Payment is not awaiting payment" }, { status: 409 });
    }

    // One live intent per payment: cancel the previous one so a stale, cheaper intent cannot be paid (#180).
    // An intent that already took (or is taking) money must stay stored, or its webhook no longer matches.
    // Payments opened before ids were stored have none: find their intents by metadata (ids are cuids, safe to quote).
    const previousIntentId = payment.stripePaymentIntentId;
    const previousIntents = previousIntentId
      ? [await stripe.paymentIntents.retrieve(previousIntentId)]
      : (await stripe.paymentIntents.search({ query: `metadata['paymentId']:'${payment.id}'`, limit: 100 })).data;
    for (const previous of previousIntents) {
      if (previous.status === "succeeded") {
        await confirmPaymentFromIntent(previous);
        return NextResponse.json({ error: "Payment already completed" }, { status: 409 });
      }
      if (previous.status === "processing" || previous.status === "requires_capture") {
        return NextResponse.json({ error: "Payment is still processing" }, { status: 409 });
      }
    }
    for (const previous of previousIntents) {
      if (previous.status === "canceled") continue;
      await stripe.paymentIntents.cancel(previous.id).catch(async (error) => {
        // A parallel request may have cancelled it first; anything else (e.g. it just succeeded) must stop here.
        if ((await stripe.paymentIntents.retrieve(previous.id)).status !== "canceled") throw error;
      });
    }

    const eventOwnerStripeId = payment.registration.event.owner?.stripeConnectId;
    const amountInCents = payment.amountCents;
    const applicationFeeAmount =
        eventOwnerStripeId && (await shouldApplyPlatformFeeForEvent(payment.registration.eventId))
            ? calculatePlatformFeeAmount(amountInCents)
            : 0;

    // Create PaymentIntent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInCents,
      currency: payment.currency.toLowerCase(),
      automatic_payment_methods: {
        enabled: true,
      },
      metadata: {
        paymentId: payment.id,
        registrationId: payment.registrationId,
        eventId: payment.registration.eventId.toString(),
        userId: session.user.id,
      },
      ...(eventOwnerStripeId && {
        transfer_data: {
          destination: eventOwnerStripeId,
        },
        on_behalf_of: eventOwnerStripeId,
        ...(applicationFeeAmount > 0 && { application_fee_amount: applicationFeeAmount }),
      }),
    });

    // Conditional store: a parallel call that already replaced the intent wins, and ours is never shown.
    const stored = await prisma.payment.updateMany({
      where: { id: payment.id, paymentStatus: "PENDING", stripePaymentIntentId: previousIntentId },
      data: { stripePaymentIntentId: paymentIntent.id },
    });
    if (stored.count !== 1) {
      await stripe.paymentIntents.cancel(paymentIntent.id).catch(() => undefined);
      return NextResponse.json({ error: "Payment changed, please retry" }, { status: 409 });
    }

    return NextResponse.json({ 
      clientSecret: paymentIntent.client_secret 
    });

  } catch (error) {
    console.error("Error creating payment intent:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
