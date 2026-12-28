import { clockTime, type ScheduleItem } from "@/lib/events/schedule";
import type { VenuePlace } from "@/types/schemas/event/venue-map";
import type { CompanionSession, SessionState } from "./contract";

/** The program by start time. Sessions without an id have only their position as key, which the next edit can change. */
export function programSessions(schedule: unknown, places: VenuePlace[]): CompanionSession[] {
  if (!Array.isArray(schedule)) return [];
  return (schedule as Partial<ScheduleItem>[])
    .map((item, index) => {
      const place = places.find(({ id }) => id === item?.locationId);
      return {
        // The same key as in mapSessions(), so before filtering and sorting.
        key: item?.id || String(index), savable: !!item?.id,
        title: String(item?.title ?? ""), start: clockTime(item?.startTime), end: clockTime(item?.endTime),
        place: place ? [place.name, place.floor].filter(Boolean).join(", ") : item?.location ?? "",
        placeId: place?.id ?? null, description: item?.description ?? "",
      };
    })
    .filter(({ title, start }) => title && !Number.isNaN(Date.parse(`${start}Z`)))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

export const REMOVED = "removed";
/** What an alert is about. A corrected title is not worth one. */
export const sessionState = (session: Pick<SessionState, "start" | "end" | "place"> | undefined) =>
  session ? JSON.stringify([session.start, session.end, session.place]) : REMOVED;

/** The clock at a place with this time zone, as "2026-05-03T19:00". Null for an unknown time zone. */
export function clockIn(timeZone: string, now: Date) {
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .format(now).replace(" ", "T");
  } catch {
    return null;
  }
}
