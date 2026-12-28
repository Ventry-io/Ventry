import { serverEnv } from "@/env/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/prisma";
import { getSession } from "@/lib/auth/session";

// An empty key would make every unsubscribe link forgeable.
function requireSecret() {
  if (!serverEnv.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set");
  return serverEnv.BETTER_AUTH_SECRET;
}

export type UnsubscribeScope = "marketing" | "community";

const API_PATH: Record<UnsubscribeScope, string> = {
  marketing: "/api/communications/unsubscribe",
  community: "/api/community/unsubscribe",
};

/** Unsubscribe links carry an HMAC so nobody can opt out other attendees by guessing ids (#192). */
function sign(registrationId: string, scope: UnsubscribeScope) {
  return createHmac("sha256", requireSecret())
    .update(`${scope}-unsubscribe:${registrationId}`)
    .digest("base64url");
}

export function verifyUnsubscribeToken(registrationId: string, token: string, scope: UnsubscribeScope = "marketing") {
  const expected = Buffer.from(sign(registrationId, scope));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** `page` for humans (confirm button), `oneClick` for the RFC 8058 List-Unsubscribe header. */
export function unsubscribeLinks(baseUrl: string, registrationId: string, scope: UnsubscribeScope = "marketing") {
  const params = new URLSearchParams({ registrationId, token: sign(registrationId, scope) });
  return {
    page: `${baseUrl}/unsubscribe?${params}&scope=${scope}`,
    oneClick: `${baseUrl}${API_PATH[scope]}?${params}`,
  };
}

export function unsubscribeApiPath(scope: UnsubscribeScope) {
  return API_PATH[scope];
}

/**
 * GET never changes state: link scanners and prefetchers open every mail link (#172.5). It forwards to the
 * confirmation page. POST unsubscribes: RFC 8058 one-click from mail clients, or the page's form.
 */
export function unsubscribeHandlers(scope: UnsubscribeScope, data: { marketingOptOut: true } | { communityNotifications: false }) {
  return {
    GET(req: NextRequest) {
      const target = new URL("/unsubscribe", req.url);
      for (const [key, value] of req.nextUrl.searchParams) target.searchParams.set(key, value);
      target.searchParams.set("scope", scope);
      return NextResponse.redirect(target);
    },
    async POST(req: NextRequest) {
      const params = req.nextUrl.searchParams;
      const registrationId = params.get("registrationId");
      const token = params.get("token");
      const tokenValid = Boolean(registrationId && token && verifyUnsubscribeToken(registrationId, token, scope));
      // Mails sent before signed links carry no token: the signed-in owner may still unsubscribe their own registration.
      const ownerId = !tokenValid && registrationId ? (await getSession(req.headers))?.user?.id : undefined;
      if (!registrationId || (!tokenValid && !ownerId)) {
        return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 400 });
      }
      const where = tokenValid ? { id: registrationId } : { id: registrationId, userId: ownerId };
      const registration = await prisma.registration.update({ where, data, select: { eventId: true } }).catch(() => null);
      if (!registration) return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 400 });
      // The confirmation form sends `confirm`; mail clients send `List-Unsubscribe=One-Click` and want a plain 2xx.
      const form = await req.formData().catch(() => null);
      return form?.has("confirm")
        ? NextResponse.redirect(new URL(`/events/${registration.eventId}?status=unsubscribed`, req.url), 303)
        : NextResponse.json({ ok: true });
    },
  };
}
