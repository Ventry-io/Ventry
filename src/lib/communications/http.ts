import { NextResponse } from "next/server";
import { forbiddenResponse } from "@/lib/auth/admin";
import { checkEventAdminAuth, type EventAdminAuthResult } from "@/lib/auth/event-admin";
import { parseEventId } from "@/lib/rooms/http";

/** Audiences contain attendee data: event access plus the COMMUNICATIONS permission. */
export async function authorizeCommunications(
  headers: Headers,
  eventIdRaw: string,
  requireWrite: boolean,
): Promise<{ eventId: number; auth: EventAdminAuthResult } | { response: NextResponse }> {
  const eventId = parseEventId(eventIdRaw);
  if (!eventId) return { response: NextResponse.json({ error: "Invalid event id" }, { status: 400 }) };
  const auth = await checkEventAdminAuth(eventId, headers, "COMMUNICATIONS", requireWrite);
  if (!auth.authorized) {
    return {
      response:
        auth.error === "Event not found"
          ? NextResponse.json({ error: auth.error }, { status: 404 })
          : forbiddenResponse(auth.error),
    };
  }
  return { eventId, auth };
}
