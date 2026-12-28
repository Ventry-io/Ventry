import type { CompanionBundle, CompanionEvent, SavedCompanionSession } from "./contract";

/** Session key to "saved" or "not saved". */
export type Pending = Record<string, boolean>;

export const SCREENS = ["home", "ticket", "schedule", "map", "community", "notifications"] as const;
export type Screen = (typeof SCREENS)[number];

/** "#/12/map/abc": event 12, map screen, route to session abc. "#/ticket": ticket of the current event. */
export function parseHash(hash: string): { eventId: number | null; screen: Screen; session: string | null } {
  const [, id, screen, session] = /^#(?:\/(\d{1,10}))?(?:\/([a-z]+))?(?:\/([^/]+))?$/.exec(hash) ?? [];
  let key: string | null = null;
  try { key = session ? decodeURIComponent(session) : null; } catch { /* A broken link opens the plain map. */ }
  return { eventId: id ? Number(id) : null, screen: SCREENS.find(name => name === screen) ?? "home", session: key };
}
export const screenHash = (eventId: number | null, screen: Screen, session?: string) =>
  `#${eventId === null ? "" : `/${eventId}`}/${screen}${session ? `/${encodeURIComponent(session)}` : ""}`;

/** The event that runs now or comes next, otherwise the last one. The list is sorted by start. */
export const defaultEvent = (events: CompanionEvent[], now: number) =>
  events.find(({ endDate, cancelled }) => !cancelled && Date.parse(endDate) > now) ?? events.at(-1);

/** The saved sessions as the visitor left them, also before the server knows. */
export function withPending({ saved, schedule }: CompanionBundle, pending: Pending): SavedCompanionSession[] {
  const result = saved.filter(({ key }) => pending[key] !== false).map(session => pending[session.key] && !session.removed ? { ...session, before: null } : session);
  for (const session of schedule) {
    if (!pending[session.key] || !session.savable || result.some(({ key }) => key === session.key)) continue;
    const { key, title, start, end, place } = session;
    result.push({ key, title, start, end, place, before: null, removed: false });
  }
  return result.sort((a, b) => a.start.localeCompare(b.start));
}

/** `clock` is the time at the venue, as "2026-05-03T19:00". */
export const nextSession = (saved: SavedCompanionSession[], clock: string) =>
  saved.find(({ start, end, removed }) => !removed && (start > clock || end > clock));
