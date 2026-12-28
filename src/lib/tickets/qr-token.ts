import { serverEnv } from "@/env/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getCheckInEligibility, type CheckInEligibilityInput } from "./check-in";

function secret() {
  const value = serverEnv.BETTER_AUTH_SECRET;
  if (!value) throw new Error("BETTER_AUTH_SECRET is required to sign ticket QR codes");
  return value;
}

/** Unguessable per-ticket token for the QR payload; derived, so no DB column and no migration. */
export function ticketQrToken(eventId: number, ticketId: number) {
  return createHmac("sha256", secret()).update(`ticket-qr:${eventId}:${ticketId}`).digest("base64url").slice(0, 22);
}

export function isValidTicketQrToken(eventId: number, ticketId: number, token: string) {
  const expected = Buffer.from(ticketQrToken(eventId, ticketId));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Token for the attendee's own QR, issued only when the scanner would accept the ticket (#181). */
export function qrTokenIfEligible(eventId: number, ticketId: number, input: Omit<CheckInEligibilityInput, "scanOnce">) {
  return getCheckInEligibility({ ...input, scanOnce: false }).eligible ? ticketQrToken(eventId, ticketId) : null;
}
