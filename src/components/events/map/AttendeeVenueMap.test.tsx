import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyVenueMap, type VenueMap } from "@/types/schemas/event/venue-map";
import AttendeeVenueMap from "./AttendeeVenueMap";
import type { Here } from "./useIndoorNavigation";

type MapProps = { indoor?: boolean; viewKey?: string; position?: { lat: number; lng: number } | null; onSelect: (id: string) => void; onMapClick: (point: { lat: number; lng: number }) => void };
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => (props: MapProps) => { shown.props = props; return <div data-testid="map" />; } }));
const mapProps = () => shown.props as MapProps;

// 100 m x 100 m per floor, one corridor each along the middle.
const floor = (id: string, name: string) => ({ id, name, url: null, widthMeters: 100, aspect: 1 });
const corridor = (floorId: string) => ({ id: `path-${floorId}`, floorId, points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] });
const corner = (east: number, north: number) => ({ lat: north / 111_319, lng: east / 111_319 });
const hotel: VenueMap = {
  ...emptyVenueMap(),
  // 2 km wide. What happens at the boundary is tested in PanelNavigation.test.tsx.
  boundary: { confirmed: true, areas: [{ id: "site", points: [corner(-1000, -1000), corner(1000, -1000), corner(1000, 1000), corner(-1000, 1000)] }], excluded: [] },
  floors: [floor("g", "Ground floor"), floor("u", "Floor 1")],
  locations: [
    { id: "lobby", name: "Lobby", description: "", floorId: "g", x: 0.1, y: 0.5 },
    { id: "panel", name: "Panel room", description: "Seats 80", floorId: "u", x: 0.3, y: 0.46 },
  ],
  rooms: [
    { id: "r1", floorId: "u", name: "", locationId: "panel", points: [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.2 }, { x: 0.4, y: 0.48 }, { x: 0.2, y: 0.48 }], doors: [{ x: 0.3, y: 0.48 }] },
    { id: "r2", floorId: "u", name: "Storage", locationId: null, points: [{ x: 0.6, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.8, y: 0.48 }, { x: 0.6, y: 0.48 }], doors: [] },
  ],
  paths: [corridor("g"), corridor("u")],
  connectors: [{ id: "s", kind: "stairs", name: "Stairs", stops: [{ floorId: "g", x: 0.7, y: 0.5 }, { floorId: "u", x: 0.7, y: 0.5 }] }],
};
const gate = { id: "gate", name: "Gate", description: "", lat: 52, lng: 13 };

const watches = new Map<number, [PositionCallback, PositionErrorCallback]>();
const watchPosition = vi.fn((success: PositionCallback, failure: PositionErrorCallback) => {
  const id = watchPosition.mock.calls.length;
  watches.set(id, [success, failure]);
  return id;
});
const flush = () => act(async () => {});
const fix = (east: number, accuracy = 8, north = 0) => act(() => {
  for (const [report] of [...watches.values()]) report({ coords: { latitude: north / 111_319, longitude: east / 111_319, accuracy, speed: null, heading: null }, timestamp: Date.now() } as unknown as GeolocationPosition);
});
/** Asks for a route and passes the check that the visitor is in the venue. */
const askForRoute = async () => {
  click("Route");
  await flush();
  fix(0);
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const status = () => screen.getByRole("status").textContent;

function Page({ map = hotel, start = "panel", hereId, goTo }: { map?: VenueMap; start?: string | null; hereId?: string; goTo?: string }) {
  const [id, setId] = useState<string | null>(start);
  const [here, setHere] = useState<Here | null>(map.locations.find(location => location.id === hereId) ?? null);
  return <AttendeeVenueMap eventId={7} map={map} selectedId={id} onSelect={setId} here={here} onHere={setHere} goTo={goTo}
    sessions={[{ key: "a", title: "Fursuit panel", time: "8 PM", locationId: "panel" }]} />;
}

beforeEach(() => {
  watchPosition.mockClear();
  watches.clear();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { geolocation: { watchPosition, clearWatch: (id: number) => watches.delete(id) } }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AttendeeVenueMap in a building", () => {
  it("shows the floor of the selected place without GPS or a street map", () => {
    render(<Page />);
    expect(mapProps()).toMatchObject({ indoor: true, viewKey: "u" });
    expect(screen.getByText("Fursuit panel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Outside" })).toBeNull();
    click("Ground floor");
    expect(mapProps().viewKey).toBe("g");
  });

  it("selects a location by its room, but not a room that is only drawn", async () => {
    render(<Page start={null} />);
    click("Floor 1");
    const tap = (east: number, north: number) => act(() => mapProps().onMapClick({ lat: north / 111_319, lng: east / 111_319 }));
    tap(20, 20);
    expect(screen.queryByRole("button", { name: "Route" })).toBeNull();
    tap(-20, 20);
    expect(screen.getByRole("heading", { name: "Panel room" })).toBeTruthy();
    // As a starting point, any room will do.
    await askForRoute();
    tap(20, 20);
    expect(screen.queryByText(/From Storage/)).toBeNull();
    click("Floor 1");
    tap(20, 20);
    expect(screen.getByText(/From Storage/)).toBeTruthy();
  });

  it("asks where the visitor is, then guides across floors to the place", async () => {
    render(<Page />);
    await askForRoute();
    expect(status()).toMatch(/Which floor are you on/);
    // The map still shows the floor of the destination, so a tap there does not count yet.
    act(() => mapProps().onSelect("panel"));
    expect(status()).toMatch(/Which floor are you on/);
    click("Ground floor");
    expect(mapProps().viewKey).toBe("g");
    expect(status()).toMatch(/Where are you on Ground floor/);
    act(() => mapProps().onSelect("lobby"));
    expect(screen.getByRole("list", { name: "Directions" }).textContent).toBe("60 m: Take the stairs up to Floor 140 m: Panel room is on your right");

    click("Start");
    expect(status()).toBe("60 mTake the stairs up to Floor 1Then: Panel room is on your right");
    click("I'm on Floor 1");
    expect(mapProps().viewKey).toBe("u");
    click("Back");
    expect(mapProps().viewKey).toBe("g");
    click("I'm on Floor 1");
    click("I'm there");
    expect(status()).toBe("You have arrived at Panel room");
    click("Done");
    expect(screen.getByRole("button", { name: "Route" })).toBeTruthy();
    expect(watches.size).toBe(0);
  });

  it("moves the dot with counted steps, but not past the turn", async () => {
    render(<Page hereId="lobby" />);
    await askForRoute();
    click("Start");
    const before = mapProps().position?.lng ?? 0;
    const walk = (seconds: number, from: number) => {
      for (let time = from; time < from + seconds * 1000; time += 20) {
        const event = new Event("devicemotion");
        Object.defineProperties(event, { timeStamp: { value: time }, accelerationIncludingGravity: { value: { x: 0, y: 0, z: 9.81 + 2.5 * Math.sin(time / 500 * 2 * Math.PI) } } });
        act(() => { window.dispatchEvent(event); });
      }
    };
    walk(10, 0);
    // About 20 steps of 0.7 m.
    expect(((mapProps().position?.lng ?? 0) - before) * 111_319).toBeCloseTo(14, -1);
    walk(120, 10_000);
    expect((mapProps().position?.lng ?? 0) * 111_319).toBeCloseTo(20, 0);
    expect(status()).toMatch(/^Take the stairs/);
  });

  it("starts at a scanned position code and reroutes from a tapped spot", async () => {
    render(<Page hereId="lobby" start={null} />);
    expect(status()).toMatch(/You are here: Lobby/);
    fireEvent.click(screen.getByText("Panel room"));
    await askForRoute();
    click("Start");
    click("I'm somewhere else");
    // The spot of the stairs, 20 m right of the center.
    act(() => mapProps().onMapClick({ lat: 0, lng: 20 / 111_319 }));
    expect(status()).toMatch(/^Take the stairs up/);
  });

  it("opens the navigation between sessions from the schedule and from the search", () => {
    render(<Page start={null} goTo="a" />);
    expect(screen.getByRole("heading", { name: "Weg zum nächsten Panel" })).toBeTruthy();
    expect(watchPosition).not.toHaveBeenCalled();
    click("Zum Plan");
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a session or a place" }), { target: { value: "fursuit" } });
    click("Route to Fursuit panel, 8 PM");
    expect(screen.getByRole("heading", { name: "Weg zum nächsten Panel" })).toBeTruthy();
  });

  it("shows no route to a place outside of the venue", async () => {
    render(<Page hereId="lobby" />);
    click("Route");
    await flush();
    fix(3000);
    expect(screen.getByText("Du bist nicht in der Venue")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Directions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(watches.size).toBe(0);
    click("Cancel");
    expect(screen.getByRole("button", { name: "Route" })).toBeTruthy();
  });

  describe("with a GPS point", () => {
    // North is up. The center of the plan is at 0°/0°, so coordinates on the earth and on the map are the same.
    const calibrated: VenueMap = { ...hotel, gps: { rotation: 0, points: [{ id: "p", floorId: "g", x: 0.5, y: 0.5, lat: 0, lng: 0 }] } };
    const oneFloor: VenueMap = {
      ...calibrated, floors: [hotel.floors[0]], connectors: [], rooms: [], paths: [corridor("g")],
      locations: [hotel.locations[0], { ...hotel.locations[1], floorId: "g" }],
    };
    const dotEast = () => (mapProps().position?.lng ?? Number.NaN) * 111_319;

    it("starts the route without asking anything on a single floor", async () => {
      render(<Page map={oneFloor} />);
      click("Route");
      expect(status()).toMatch(/Finding your position/);
      expect(screen.queryByRole("list", { name: "Directions" })).toBeNull();
      await flush();
      // 3 m beside the corridor: the route still starts on it.
      fix(30, 8, 3);
      expect(screen.getByRole("list", { name: "Directions" }).textContent).toBe("50 m: Panel room is on your right");
      expect(screen.getByText(/From your GPS position, accurate to about 8 m/)).toBeTruthy();
      expect(dotEast()).toBeCloseTo(30, 0);
      click("Start");
      // 50 m to go. The dot follows GPS as far as its accuracy says.
      fix(0);
      expect(dotEast()).toBeCloseTo(8, 0);
      fix(0, 40);
      expect(dotEast()).toBeCloseTo(8, 0);
    });

    it("asks only for the floor in a building with several floors", async () => {
      render(<Page map={calibrated} />);
      await askForRoute();
      click("Ground floor");
      fix(-10);
      expect(screen.getByRole("list", { name: "Directions" }).textContent).toMatch(/^30 m: Take the stairs up/);
    });

    it("lets the visitor tap the plan if GPS is inexact or away from the plan, but not if it is blocked", async () => {
      vi.useFakeTimers();
      render(<Page map={oneFloor} />);
      click("Route");
      await flush();
      act(() => { for (const [, fail] of [...watches.values()]) fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError); });
      expect(screen.getByText(/Zugriff auf deinen Standort ist blockiert/)).toBeTruthy();
      expect(screen.queryByText(/Where are you/)).toBeNull();
      click("Cancel");
      click("Route");
      await flush();
      fix(500, 8);
      expect(status()).toMatch(/outside of this building. Where are you/);
      click("Cancel");
      click("Route");
      await flush();
      fix(0, 60);
      act(() => { vi.advanceTimersByTime(6000); });
      expect(status()).toMatch(/only accurate to about 60 m here. Where are you/);
      act(() => mapProps().onSelect("lobby"));
      expect(screen.getByText(/From Lobby/)).toBeTruthy();
      vi.useRealTimers();
    });
  });

  it("says so when only stairs lead there", async () => {
    render(<Page hereId="lobby" />);
    await askForRoute();
    fireEvent.click(screen.getByLabelText("Avoid stairs"));
    expect(screen.getByText(/no route without stairs/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers the street map only for an outside area", () => {
    render(<Page map={{ ...hotel, outdoor: { plan: null, locations: [gate] } }} />);
    expect(mapProps().indoor).toBe(true);
    click("Outside");
    expect(mapProps().indoor).toBeUndefined();
    expect(screen.getByText("Gate")).toBeTruthy();
    cleanup();
    render(<Page map={{ ...emptyVenueMap(), outdoor: { plan: null, locations: [gate] } }} start={null} />);
    expect(mapProps().indoor).toBeUndefined();
  });
});
