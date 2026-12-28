/**
 * Public values, safe to import anywhere. Next.js replaces each literal `process.env.NEXT_PUBLIC_*` at build time, so
 * every read has to be written out. Values that differ per deployment belong in @/env/server and are passed as props.
 */
export const clientEnv = {
  brandName: process.env.NEXT_PUBLIC_BRAND_NAME || "Ventry",
  stripePublishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || undefined,
  gitCommit: process.env.NEXT_PUBLIC_GIT_COMMIT,
  gitTag: process.env.NEXT_PUBLIC_GIT_TAG,
  buildDate: process.env.NEXT_PUBLIC_BUILD_DATE,
  /** Undefined in the browser, where the auth client uses the current origin. */
  authBaseUrl: process.env.BETTER_AUTH_URL,
};
