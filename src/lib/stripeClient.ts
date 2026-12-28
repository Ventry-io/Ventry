import { clientEnv } from "@/env/client";
import { loadStripe } from '@stripe/stripe-js';
import { useColorScheme } from '@mui/material/styles';

const publishableKey = clientEnv.stripePublishableKey;

if (!publishableKey) {
    console.warn("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not set. Stripe will not work.");
}

export const stripePromise = loadStripe(publishableKey || "");

/** Stripe Elements theme matching the active MUI color scheme. */
export function useStripeAppearance() {
    const { colorScheme } = useColorScheme();
    return { theme: colorScheme === 'dark' ? 'night' : 'stripe' } as const;
}
