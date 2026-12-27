import { type NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { rethrowIfExpectedPrerenderInterruption } from "@/lib/next/prerender";
import { stripe } from "@/lib/stripe";
import { confirmPaymentFromIntent } from "@/lib/payments/confirm";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req.headers);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const paymentIntentId = searchParams.get("payment_intent");

    if (!paymentIntentId) {
      return NextResponse.json({ error: "Missing payment_intent ID" }, { status: 400 });
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    // Security check: ensure this payment intent belongs to the current user
    if (paymentIntent.metadata.userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Webhook may lag; the same checks apply here (#180).
    if (paymentIntent.status === "succeeded") await confirmPaymentFromIntent(paymentIntent);

    return NextResponse.json({ paymentIntent });

  } catch (error) {
    rethrowIfExpectedPrerenderInterruption(error);
    console.error("Error retrieving payment intent:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
