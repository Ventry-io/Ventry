import { createHmac, timingSafeEqual } from "node:crypto";

/** Unsubscribe links carry an HMAC so nobody can opt out other attendees by guessing ids. */
function sign(registrationId: string) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET)
    .update(`marketing-unsubscribe:${registrationId}`)
    .digest("base64url");
}

export function unsubscribeUrl(baseUrl: string, registrationId: string) {
  const params = new URLSearchParams({ registrationId, token: sign(registrationId) });
  return `${baseUrl}/api/communications/unsubscribe?${params}`;
}

export function verifyUnsubscribeToken(registrationId: string, token: string) {
  const expected = Buffer.from(sign(registrationId));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
