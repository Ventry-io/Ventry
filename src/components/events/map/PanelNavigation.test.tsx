import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapSession } from "@/lib/events/map-sessions";
import { emptyVenueMap, type VenueMap, VenueMapSchema } from "@/types/schemas/event/venue-map";
import AttendeeVenueMap from "./AttendeeVenueMap";
import { MAX_FIX_AGE, RELOAD_MS, SETTLE_MS } from "./useVenueAccess";

type MapProps = { viewKey: string; route: { solid: [number, number][][]; dashed: unknown[] } };
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => (props: MapProps) => { shown.props = props; return <div data-testid="map" />; } }));

// A venue of 100 x 60 m around this point. Written out apart from the code under test on purpose.
const CENTER = { lat: 52.5163, lng: 13.3777 };
const DEGREE = 40_075_017 / 360;
const at = (east: number, north: number) => ({ lat: CENTER.lat + north / DEGREE, lng: CENTER.lng + east / (DEGREE * Math.cos(CENTER.lat * Math.PI / 180)) });
const box = (id: string, west: number, south: number, east: number, north: number) => ({ id, points: [at(west, south), at(east, south), at(east, north), at(west, north)] });

const floor = (id: string, name: string) => ({ id, name, url: null, widthMeters: 100, aspect: 0.6 });
const place = (id: string, floorId: string, x: number) => ({ id, name: `Room ${id}`, description: "", floorId, x, y: 0.3 });
const room = (id: string, floorId: string, x: number) => ({
  id: `room-${id}`, floorId, name: "", locationId: id, doors: [{ x, y: 0.46 }],
  points: [{ x: x - 0.1, y: 0.1 }, { x: x + 0.1, y: 0.1 }, { x: x + 0.1, y: 0.46 }, { x: x - 0.1, y: 0.46 }],
});
const corridor = (id: string, floorId: string, from = 0.1, to = 0.9) => ({ id, floorId, points: [{ x: from, y: 0.5 }, { x: to, y: 0.5 }] });
const venue: VenueMap = {
  ...emptyVenueMap(),
  floors: [floor("g", "Erdgeschoss"), floor("u", "1. Etage")],
  locations: [place("A", "g", 0.2), place("B", "g", 0.8), place("C", "u", 0.8)],
  rooms: [room("A", "g", 0.2), room("B", "g", 0.8), room("C", "u", 0.8)],
  paths: [corridor("wg", "g"), corridor("wu", "u")],
  connectors: [{ id: "s", kind: "stairs", name: "Stairs", stops: [{ floorId: "g", x: 0.5, y: 0.5 }, { floorId: "u", x: 0.5, y: 0.5 }] }],
  boundary: { confirmed: true, areas: [box("v", -50, -30, 50, 30)], excluded: [] },
};
const session = (key: string, locationId: string | null): MapSession => ({ key, title: `Panel ${key}`, time: "20:00", locationId });
const sessions = [session("a", "A"), session("a2", "A"), session("b", "B"), session("c", "C"), session("none", null)];

const watches = new Map<number, [PositionCallback, PositionErrorCallback]>();
const getCurrentPosition = vi.fn();
const request = vi.fn();
let lastId = 0;
/** Every watch ever started, to deliver results after its end. */
let allWatches: PositionCallback[] = [];

const position = (east: number, north: number, accuracy: number, age = 0) => {
  const { lat, lng } = at(east, north);
  return { coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() - age } as GeolocationPosition;
};
const fix = (east: number, north = 0, accuracy = 5, age = 0) => act(async () => { for (const [report] of [...watches.values()]) report(position(east, north, accuracy, age)); });
const fail = (code: number) => act(async () => { for (const [, report] of [...watches.values()]) report({ code } as GeolocationPositionError); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const choose = async (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: label }));
  await act(async () => { fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: new RegExp(`^${option},`) })); });
};

/** The drawn line in meters on the floor plan. The parts of a route share the point where the visitor turns. */
const line = () => (shown.props as MapProps).route.solid.flat()
  .map(point => point.map(value => Math.round(value * DEGREE * 10) / 10 + 0))
  .filter((point, index, all) => String(point) !== String(all[index - 1]));
const expectNoRoute = () => {
  expect(line()).toEqual([]);
  expect((shown.props as MapProps).route.dashed).toEqual([]);
  expect(screen.queryByRole("list", { name: "Wegbeschreibung" })).toBeNull();
};
const OUTSIDE = "Du bist nicht in der Venue";

const page = (map: VenueMap, program: MapSession[], goTo: string, eventId = 7) =>
  <AttendeeVenueMap eventId={eventId} map={map} sessions={program} selectedId={null} onSelect={() => {}} here={null} onHere={() => {}} goTo={goTo} />;
const open = (map = venue, goTo = "b", program = sessions) => render(page(map, program, goTo));
const ask = async (map = venue, from = "a", goTo = "b") => {
  const view = open(map, goTo);
  await choose("Von welchem Panel kommst du?", `Panel ${from}`);
  await click("Route anzeigen");
  return view;
};

beforeEach(() => {
  vi.useFakeTimers();
  watches.clear();
  allWatches = [];
  getCurrentPosition.mockReset();
  request.mockReset().mockRejectedValue(new TypeError("offline"));
  vi.stubGlobal("fetch", request);
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
    watchPosition: (success: PositionCallback, failure: PositionErrorCallback) => { watches.set(++lastId, [success, failure]); allWatches.push(success); return lastId; },
    clearWatch: (id: number) => watches.delete(id),
    getCurrentPosition,
  } });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  // No routing service, no map service with directions: only the event's own map is loaded, and no position is sent.
  for (const [url, options] of request.mock.calls) {
    expect(url).toMatch(/^\/api\/event\/\d+\/venue-map$/);
    expect(options?.body).toBeUndefined();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "geolocation");
});

describe("navigation between sessions", () => {
  it("uses a map that can be saved", () => expect(VenueMapSchema.safeParse(venue).success).toBe(true));

  it("asks for the previous session and does not touch the position before that", async () => {
    open();
    expect((screen.getByRole("button", { name: "Route anzeigen" }) as HTMLButtonElement).disabled).toBe(true);
    expect(allWatches).toHaveLength(0);
    expect(request).not.toHaveBeenCalled();
    expectNoRoute();
  });

  it("draws the line along the corridor from door to door inside the venue", async () => {
    await ask();
    // The chosen start does not replace the check.
    expectNoRoute();
    expect(screen.getByRole("status").textContent).toMatch(/wird geprüft/);
    await fix(0);
    expect(line()).toEqual([[-30, 2.4], [-30, 0], [30, 0], [30, 2.4]]);
    expect(screen.getByRole("list", { name: "Wegbeschreibung" })).toBeTruthy();
    await click("Navigation beenden");
    expectNoRoute();
    expect(watches.size).toBe(0);
    // Leaves time for the short timers of the UI library. The ones of the check are longer.
    await wait(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts at the session, not at the position", async () => {
    await ask();
    await fix(20, -20);
    expect(line()[0]).toEqual([-30, 2.4]);
  });

  it("says that a visitor 80 m east is not in the venue", async () => {
    await ask();
    await fix(80);
    expect(screen.getByText(OUTSIDE).textContent).toBe(OUTSIDE);
    expectNoRoute();
    expect(watches.size).toBe(0);
    // The plan stays visible.
    expect(screen.getByTestId("map")).toBeTruthy();
  });

  it("calls a position at the edge unclear, and a new check can succeed", async () => {
    await ask();
    await fix(49, 0, 8);
    await wait(SETTLE_MS);
    expect(screen.getByText("Dein Standort ist zu ungenau. Bitte versuche es erneut.")).toBeTruthy();
    expect(screen.queryByText(OUTSIDE)).toBeNull();
    expectNoRoute();
    await click("Standort erneut prüfen");
    expectNoRoute();
    await fix(0);
    expect(line()).toHaveLength(4);
  });

  it("does not let a new check bypass the result", async () => {
    await ask();
    await fix(80);
    await click("Standort erneut prüfen");
    expectNoRoute();
    await fix(80);
    expect(screen.getByText(OUTSIDE)).toBeTruthy();
    expectNoRoute();
  });

  it("counts a cut-out as outside", async () => {
    await ask({ ...venue, boundary: { confirmed: true, areas: [box("v", -50, -30, 50, 30)], excluded: [box("x", 10, -25, 45, -2)] } });
    await fix(28, -13);
    expect(screen.getByText(OUTSIDE)).toBeTruthy();
    expectNoRoute();
  });

  it.each([[1, /ist blockiert/], [2, /nicht verfügbar/], [3, /zu lange gedauert/]])("explains location error %i without claiming that the visitor is outside", async (code, message) => {
    await ask();
    await fail(code);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText(OUTSIDE)).toBeNull();
    expect(screen.getByRole("button", { name: "Standort erneut prüfen" })).toBeTruthy();
    expectNoRoute();
  });

  it("does not use an old position or a broken one", async () => {
    await ask();
    await fix(0, 0, 5, MAX_FIX_AGE + 1000);
    expectNoRoute();
    await wait(60_000);
    expect(screen.getByText(/Dein Standort ist veraltet/)).toBeTruthy();
    await click("Standort erneut prüfen");
    await fix(0, 0, Number.NaN);
    await wait(SETTLE_MS);
    expect(screen.getByText(/keine brauchbaren Standortdaten/)).toBeTruthy();
    expectNoRoute();
  });

  it("removes the route when the visitor walks out, even if older work finishes later", async () => {
    await ask();
    await fix(0);
    // Keeps the check alive until the map is loaded again.
    await wait(25_000);
    await fix(0);
    await wait(25_000);
    await fix(0);
    let finish: (response: Response) => void = () => {};
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await wait(RELOAD_MS - 50_000);
    expect(request).toHaveBeenCalledTimes(2);
    expect(line()).toHaveLength(4);

    await fix(80);
    expect(screen.getByText(OUTSIDE)).toBeTruthy();
    expectNoRoute();
    await act(async () => {
      finish(Response.json({ map: { ...venue, connectors: [] }, sessions }));
      allWatches[0](position(0, 0, 5));
    });
    await wait(120_000);
    expect(screen.getByText(OUTSIDE)).toBeTruthy();
    expectNoRoute();
  });

  it("removes the route when no new position comes", async () => {
    await ask();
    await fix(0);
    await wait(MAX_FIX_AGE + 100);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    await wait(15_000);
    expect(screen.getByText(/Dein Standort ist veraltet/)).toBeTruthy();
    expectNoRoute();
  });

  it("checks again when the visitor comes back to the tab", async () => {
    await ask();
    await fix(0);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expectNoRoute();
    expect(watches.size).toBe(1);
    await fix(0);
    expect(line()).toHaveLength(4);
  });

  it("stops everything when the page closes or shows another venue", async () => {
    const view = await ask();
    await fix(0);
    await act(async () => { view.rerender(page(structuredClone(venue), sessions, "b", 8)); });
    expectNoRoute();
    expect(watches.size).toBe(0);
    await act(async () => allWatches[0](position(0, 0, 5)));
    expectNoRoute();
    await click("Route anzeigen");
    await fix(0);
    expect(line()).toHaveLength(4);
    view.unmount();
    expect(watches.size).toBe(0);
    // Leaves time for the short timers of the UI library. The ones of the check are longer.
    await wait(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("draws only the shown floor and names the floor at the stairs", async () => {
    await ask(venue, "a", "c");
    await fix(0);
    expect((shown.props as MapProps).viewKey).toBe("g");
    expect(line()).toEqual([[-30, 2.4], [-30, 0], [0, 0]]);
    await click("Treppe zu 1. Etage");
    expect((shown.props as MapProps).viewKey).toBe("u");
    expect(line()).toEqual([[0, 0], [30, 0], [30, 2.4]]);
  });

  it.each([
    ["no allowed floor change", { ...venue, connectors: [] }, "c"],
    ["separate networks", { ...venue, paths: [corridor("w1", "g", 0.1, 0.4), corridor("w2", "g", 0.6, 0.9)], connectors: [] }, "b"],
  ])("finds no way with %s", async (_, map, goTo) => {
    await ask(map, "a", goTo);
    await fix(0);
    expect(screen.getByText("Kein begehbarer Weg zwischen diesen Räumen gefunden.")).toBeTruthy();
    expectNoRoute();
    expect(watches.size).toBe(0);
  });

  it("names the same room and a missing room, but only inside the venue", async () => {
    await ask(venue, "a", "a2");
    expect(screen.queryByText("Beide Panels sind im selben Raum.")).toBeNull();
    await fix(0);
    expect(screen.getByText("Beide Panels sind im selben Raum.")).toBeTruthy();
    expectNoRoute();
    // Other sessions need a new check.
    await choose("Nächstes Panel", "Panel none");
    expect(screen.queryByText(/kein Raum/)).toBeNull();
    await click("Route anzeigen");
    await fix(0);
    expect(screen.getByText("Für „Panel none“ ist kein Raum im Gebäudeplan eingetragen.")).toBeTruthy();
    expectNoRoute();
  });

  it.each([
    ["boundary", { ...venue, boundary: null }],
    ["confirmation", { ...venue, boundary: { confirmed: false, areas: [box("v", -50, -30, 50, 30)], excluded: [] } }],
    ["walkways", { ...venue, paths: [] }],
  ])("has no navigation without %s, and does not ask for the position", async (_, map) => {
    await ask(map);
    expect(screen.getByText("Für diese Venue ist noch keine Navigation verfügbar.")).toBeTruthy();
    expect(allWatches).toHaveLength(0);
    expectNoRoute();
  });

  it("leads to the current room after the session moved, on the newly published map", async () => {
    request.mockImplementation(async () => Response.json({ map: venue, sessions }));
    await ask();
    await wait(0);
    await fix(0);
    expect(line().at(-1)).toEqual([30, 2.4]);
    // The organizer publishes a new entrance and moves the session. Until then, a draft exists only in their browser.
    const rooms = venue.rooms.map(item => item.id === "room-C" ? { ...item, doors: [{ x: 0.75, y: 0.46 }] } : item);
    request.mockImplementation(async () => Response.json({ map: { ...venue, rooms }, sessions: sessions.map(item => item.key === "b" ? { ...item, locationId: "C" } : item) }));
    await wait(25_000);
    await fix(0);
    await wait(25_000);
    await fix(0);
    await wait(RELOAD_MS - 50_000);
    await click("Treppe zu 1. Etage");
    expect(line().at(-1)).toEqual([25, 2.4]);
  });

  it("starts a new check if the published boundary changed", async () => {
    await ask();
    await fix(0);
    await wait(25_000);
    await fix(0);
    await wait(25_000);
    await fix(0);
    request.mockImplementation(async () => Response.json({ map: { ...venue, boundary: { confirmed: true, areas: [box("n", 10, -30, 50, 30)], excluded: [] } }, sessions }));
    await wait(RELOAD_MS - 50_000);
    expectNoRoute();
    expect(watches.size).toBe(1);
    await fix(0);
    expect(screen.getByText(OUTSIDE)).toBeTruthy();
  });

  it("ends the navigation if the event is no longer visible to the visitor", async () => {
    request.mockImplementation(async () => new Response(null, { status: 404 }));
    await ask();
    expect(screen.getByText(/keine Navigation verfügbar/)).toBeTruthy();
    expect(allWatches).toHaveLength(0);
  });
});
