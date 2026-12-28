import { describe, expect, it } from "vitest";
import type { CompanionBundle, CompanionEvent } from "./contract";
import { clockIn, programSessions } from "./program";
import { defaultEvent, nextSession, parseHash, screenHash, withPending } from "./view";

const session = (key: string, start: string, more = {}) => ({ key, title: key, start, end: "", place: "", placeId: null, description: "", savable: true, ...more });
const saved = (key: string, start: string, more = {}) => ({ key, title: key, start, end: "", place: "", before: null, removed: false, ...more });

describe("companion view", () => {
  it("reads and writes links to screens", () => {
    expect(parseHash("#/12/map/go%2F1")).toEqual({ eventId: 12, screen: "map", session: "go/1" });
    expect(parseHash(screenHash(3, "map", "a b"))).toEqual({ eventId: 3, screen: "map", session: "a b" });
    expect(parseHash("#/3/admin")).toMatchObject({ eventId: 3, screen: "home" });
    expect(parseHash("#/3/map/%E0%A4%A")).toMatchObject({ screen: "map", session: null });
    expect(parseHash(screenHash(null, "ticket"))).toEqual({ eventId: null, screen: "ticket", session: null });
    expect(parseHash("")).toEqual({ eventId: null, screen: "home", session: null });
  });
  it("opens the running or next event, and skips cancelled ones", () => {
    const event = (id: number, endDate: string, cancelled = false) => ({ id, endDate, cancelled }) as CompanionEvent;
    const now = Date.parse("2027-05-10");
    expect(defaultEvent([event(1, "2027-05-09"), event(2, "2027-05-11", true), event(3, "2027-06-01")], now)?.id).toBe(3);
    expect(defaultEvent([event(1, "2027-05-09")], now)?.id).toBe(1);
    expect(defaultEvent([], now)).toBeUndefined();
  });
  it("shows offline changes before the server knows them", () => {
    const bundle = { schedule: [session("a", "2027-05-10T10:00"), session("b", "2027-05-10T09:00")], saved: [saved("a", "2027-05-10T10:00", { before: { place: "old" } }), saved("gone", "2027-05-10T08:00", { removed: true })] } as unknown as CompanionBundle;
    expect(withPending(bundle, {}).map(({ key }) => key)).toEqual(["gone", "a"]);
    const after = withPending(bundle, { b: true, gone: false, a: true });
    expect(after.map(({ key }) => key)).toEqual(["b", "a"]);
    expect(after[1].before).toBeNull();
  });
  it("finds the next session by the clock at the venue, including one that is running", () => {
    const list = [saved("x", "2027-05-10T08:00", { removed: true }), saved("a", "2027-05-10T09:00", { end: "2027-05-10T10:00" }), saved("b", "2027-05-10T11:00")];
    expect(nextSession(list, "2027-05-10T09:30")?.key).toBe("a");
    expect(nextSession(list, "2027-05-10T10:00")?.key).toBe("b");
    expect(nextSession(list, "2027-05-10T11:00")).toBeUndefined();
  });
  it("reads the clock of a time zone across the clock change", () => {
    expect(clockIn("Europe/Berlin", new Date("2027-01-10T23:30:00Z"))).toBe("2027-01-11T00:30");
    expect(clockIn("Europe/Berlin", new Date("2027-07-10T22:30:00Z"))).toBe("2027-07-11T00:30");
    expect(clockIn("Nowhere/None", new Date())).toBeNull();
  });
  it("sorts the program, keeps the keys of the event page and lets only sessions with an id be saved", () => {
    const program = programSessions([{ title: "Late", startTime: "2027-05-10T12:00" }, { id: "s1", title: "Early", startTime: "2027-05-10T09:00:00.000Z", locationId: "p" }, { title: "No time" }, null], [{ id: "p", name: "Hall", floor: "Ground floor" }] as never);
    expect(program).toMatchObject([{ key: "s1", start: "2027-05-10T09:00", place: "Hall, Ground floor", placeId: "p", savable: true }, { key: "0", savable: false }]);
    expect(programSessions("nonsense", [])).toEqual([]);
  });
});
