import type { VenuePlace } from "@/types/schemas/event/venue-map";

export interface ScheduleItem {
  id?: string;
  title: string;
  startTime: string;
  endTime?: string;
  location?: string;
  locationId?: string;
  description?: string;
}

/** A session as the editor shows it. */
export type ScheduleEntry = { id: string; item: ScheduleItem; start: string; end: string; day: string; place?: VenuePlace; problems: string[] };

const HOUR = 3_600_000;
/** Session times are the clock at the venue, without a time zone. Calculating in UTC avoids the clock change. */
const toMs = (time: string) => Date.parse(`${time}Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 16);

/** "2026-05-03T19:00", also for older sessions that were saved with seconds and a time zone. */
export const clockTime = (time: string | undefined) => (time ?? "").slice(0, 16);

export const scheduleItemId = (item: ScheduleItem, index: number) => item.id || `item-${index}`;

/** Moves the end along with the start, so the session keeps its length. */
export function shiftEnd(start: string, end: string, newStart: string) {
  const ms = toMs(newStart) + toMs(end) - toMs(start);
  return Number.isNaN(ms) || Math.abs(ms) > 8e15 ? end : fromMs(ms);
}

/** Why the dialog cannot save these times, or null. */
export function timeProblem(start: string, end: string) {
  if (Number.isNaN(toMs(start))) return "Enter a start time.";
  if (Number.isNaN(toMs(end))) return "Enter an end time.";
  return toMs(end) > toMs(start) ? null : "The end must be after the start.";
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  return (ms: number) => Number.isNaN(ms) ? "" : formatter.format(ms);
};
const formatDate = format({ weekday: "short", month: "short", day: "numeric" });
const formatLongDate = format({ weekday: "long", month: "long", day: "numeric" });
const formatClock = format({ hour: "numeric", minute: "2-digit" });
export const dayLabel = (day: string, long = false) => (long ? formatLongDate : formatDate)(toMs(`${day}T00:00`)) || "No date";

export function timeLabel({ start, end, day }: Pick<ScheduleEntry, "start" | "end" | "day">) {
  const from = formatClock(toMs(start)) || "No start time";
  const until = formatClock(toMs(end));
  if (!until) return from;
  return end.slice(0, 10) === day ? `${from} to ${until}` : `${from} to ${formatDate(toMs(end))}, ${until}`;
}

/** The calendar day of a date in the browser's time zone, as "2026-05-03". */
export const localDay = (value: Date | string | undefined) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return fromMs(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).slice(0, 10);
};

/** Every day of the event. Empty for an unfinished date range or one longer than a month. */
export function eventDays(startDate: Date | string | undefined, endDate: Date | string | undefined) {
  const first = localDay(startDate);
  const last = localDay(endDate);
  if (!first || !last) return [];
  const count = (toMs(`${last}T00:00`) - toMs(`${first}T00:00`)) / (24 * HOUR) + 1;
  if (count < 1 || count > 31) return [];
  return Array.from({ length: count }, (_, index) => fromMs(toMs(`${first}T00:00`) + index * 24 * HOUR).slice(0, 10));
}

/** All sessions by start time, with what the organizer should look at. */
export function scheduleEntries(items: ScheduleItem[], places: VenuePlace[], days: string[]): ScheduleEntry[] {
  const entries = items.map((item, index): ScheduleEntry => {
    const start = clockTime(item.startTime);
    const end = clockTime(item.endTime);
    const day = start.slice(0, 10);
    const place = places.find(({ id }) => id === item.locationId);
    const problems: string[] = [];
    const time = timeProblem(start, end);
    if (time) problems.push(time);
    if (days.length > 0 && !days.includes(day)) problems.push("Outside of the event dates.");
    if (item.locationId && !place) problems.push("Its location is no longer on the venue map.");
    return { id: scheduleItemId(item, index), item, start, end, day, place, problems };
  }).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));

  const room = ({ place, item }: ScheduleEntry) => place?.id ?? item.location?.trim().toLowerCase();
  for (const entry of entries) {
    const clashes = entries.filter(other => other !== entry && room(entry) && room(other) === room(entry)
      && toMs(other.start) < toMs(entry.end) && toMs(entry.start) < toMs(other.end));
    if (clashes.length) entry.problems.push(`Same location and time as ${clashes.map(({ item }) => item.title).join(", ")}.`);
  }
  return entries;
}

/** One free hour right after the last session of the day, or at 10:00. */
export function nextSlot(day: string, entries: ScheduleEntry[]) {
  const ends = entries.filter(entry => entry.day === day && entry.end.slice(0, 10) === day).map(({ end }) => end).sort();
  const start = ends.at(-1) ?? `${day}T10:00`;
  return { startTime: start, endTime: fromMs(toMs(start) + HOUR) };
}
