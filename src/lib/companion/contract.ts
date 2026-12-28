import type { RegistrationStatus } from "@/generated/prisma";
import type { MapSession } from "@/lib/events/map-sessions";
import type { VenueMap } from "@/types/schemas/event/venue-map";

/**
 * Answers of /api/companion/v1. Installed apps keep them on the device and may run older code, so within a version
 * fields are only added. Everything here can end up in the browser's storage: no names, addresses or payment data.
 */
export const COMPANION_VERSION = 1;

export type CompanionEvent = { id: number; name: string; startDate: string; endDate: string; place: string | null; cancelled: boolean };
export type CompanionEventList = { version: 1; userId: string; syncedAt: string; events: CompanionEvent[] };

/** Times are the clock at the venue ("2026-05-03T19:00"), without a time zone. */
export type SessionState = { title: string; start: string; end: string; place: string };
export type CompanionSession = SessionState & { key: string; placeId: string | null; description: string; savable: boolean };
export type SavedCompanionSession = SessionState & {
  key: string;
  /** What the attendee saw last, if the program differs now. */
  before: SessionState | null;
  removed: boolean;
};

export type CompanionBundle = {
  version: 1;
  userId: string;
  syncedAt: string;
  event: CompanionEvent & { community: { openAfterEnd: boolean; moderated: boolean } | null; hasMap: boolean };
  registration: { id: string; status: RegistrationStatus; tier: string | null; checkedInAt: string | null; payBy: string | null; muted: boolean };
  /** `qr` is null while the ticket is not valid for admission; `problem` says why. */
  ticket: { number: number; qr: string | null; problem: string | null };
  schedule: CompanionSession[];
  saved: SavedCompanionSession[];
};

export type CompanionMap = { map: VenueMap; sessions: MapSession[] };
export type PushStatus = { publicKey: string | null };
