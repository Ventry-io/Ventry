import { serverEnv } from "@/env/server";

/** Site key for the login and registration widgets, or null for no widget. verifyTurnstile still rejects an incomplete setup. */
export function turnstileSiteKey(): string | null {
  return serverEnv.TURNSTILE_ENABLED ? serverEnv.TURNSTILE_SITE_KEY ?? null : null;
}

export async function verifyTurnstile(headers?: Headers | null): Promise<boolean> {
  const { TURNSTILE_ENABLED: enabled, TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secret, TURNSTILE_HOSTNAMES: hostnames } = serverEnv;
  // Only an explicit TURNSTILE_ENABLED=false turns the check off. A missing or malformed setting rejects the request.
  if (enabled === false) return true;
  const token = headers?.get("x-captcha-response");
  if (!enabled || !secret || !siteKey || !hostnames?.length || !token || token.length > 2048) return false;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as { success?: boolean; action?: string; hostname?: string; metadata?: { result_with_testing_key?: boolean } };
    return response.ok && result.success === true &&
      // Cloudflare test keys return no action; a test secret accepts any dummy token anyway.
      (result.action === "authenticate" || result.metadata?.result_with_testing_key === true) &&
      !!result.hostname && hostnames.includes(result.hostname);
  } catch {
    return false;
  }
}
