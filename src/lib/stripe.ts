import { serverEnv } from "@/env/server";
import 'server-only'
import Stripe from 'stripe';

const apiKey = serverEnv.STRIPE_SECRET_KEY || "sk_test_placeholder";

if (!serverEnv.STRIPE_SECRET_KEY) {
  console.warn('STRIPE_SECRET_KEY is missing. Using placeholder for build/dev. Stripe calls will fail.');
}

export const stripe = new Stripe(apiKey, {
  apiVersion: '2026-02-25.clover',
  typescript: true,
});

// Platform cut on destination-charge payments (Stripe Connect
// application_fee_amount), as a percentage of the amount. Rounds down so the
// platform never takes more than the configured rate.
export function calculatePlatformFeeAmount(amountInCents: number): number {
  const feePercent = serverEnv.PLATFORM_FEE_PERCENT;
  if (feePercent <= 0) return 0;
  return Math.floor((amountInCents * feePercent) / 100);
}
