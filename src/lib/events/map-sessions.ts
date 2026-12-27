import type { ScheduleItem } from "./schedule";

/** A session as the map shows it. `locationId` is null if the program assigns no place of the map. */
export type MapSession = { key: string; title: string; time: string; locationId: string | null };

const timeFormatter = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The program for the map, by start time. Formatted on the server like the schedule itself, so both show the same time zone. */
export function mapSessions(schedule: unknown): MapSession[] {
  if (!Array.isArray(schedule)) return [];
  return (schedule as Partial<ScheduleItem>[])
    // The key must match the one in EventSchedule, so before filtering and sorting.
    .map((item, index) => ({ item, key: item?.id || String(index), start: new Date(item?.startTime ?? "") }))
    .filter(({ item, start }) => item?.title && !Number.isNaN(start.getTime()))
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map(({ item, key, start }) => ({ key, title: String(item.title), time: timeFormatter.format(start), locationId: item.locationId || null }));
}
