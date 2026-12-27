import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyVenueMap, VenueMapSchema, type VenueMap } from "@/types/schemas/event/venue-map";
import AttendeeVenueMap from "./AttendeeVenueMap";
import type { Here } from "./useIndoorNavigation";

/**
 * A simulated visitor walks through a building. The page gets what a real phone would report, noisy GPS positions
 * and the shaking of every step, and the tests compare the dot on the map with where the visitor really is.
 */
type MapProps = { viewKey?: string; position?: { lat: number; lng: number } | null };
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => (props: MapProps) => { shown.props = props; return null; } }));

type Meters = [east: number, north: number];
const METERS = 40_075_017 / 360;
const WIDTH = 80;
const DEPTH = 60;
// The building stands turned by 35° in the real world. This is separate from the code under test on purpose.
const CENTER = { lat: 52.5163, lng: 13.3777 };
const TURN = 35 * Math.PI / 180;
const toEarth = ([right, up]: Meters) => ({
  lat: CENTER.lat + (up * Math.cos(TURN) - right * Math.sin(TURN)) / METERS,
  lng: CENTER.lng + (right * Math.cos(TURN) + up * Math.sin(TURN)) / METERS / Math.cos(CENTER.lat * Math.PI / 180),
});
const spot = ([right, up]: Meters) => ({ x: right / WIDTH + 0.5, y: 0.5 - up / DEPTH });

// From the entrance 60 m along the corridor, left, and 40 m up to the stairs or the panel room.
const WALK: Meters[] = [[-30, -20], [30, -20], [30, 20]];
const UPSTAIRS: Meters[] = [[30, 20], [-20, 20]];
const floor = (id: string, name: string) => ({ id, name, url: null, widthMeters: WIDTH, aspect: DEPTH / WIDTH });
const oneFloor: VenueMap = {
  ...emptyVenueMap(),
  floors: [floor("g", "Ground floor")],
  locations: [{ id: "panel", name: "Panel room", description: "", floorId: "g", ...spot([30, 20]) }],
  paths: [{ id: "w", floorId: "g", points: WALK.map(spot) }],
  // Far around the building. What happens at the boundary is tested in PanelNavigation.test.tsx.
  boundary: { confirmed: true, areas: [{ id: "site", points: ([[-500, -500], [500, -500], [500, 500], [-500, 500]] as Meters[]).map(toEarth) }], excluded: [] },
  gps: { rotation: null, points: ([[-40, 30], [40, -30]] as Meters[]).map((at, index) => ({ id: `gps${index}`, floorId: "g", ...spot(at), ...toEarth(at) })) },
};
const twoFloors: VenueMap = {
  ...oneFloor,
  floors: [floor("g", "Ground floor"), floor("u", "Floor 1")],
  locations: [{ id: "panel", name: "Panel room", description: "", floorId: "u", ...spot([-20, 20]) }],
  paths: [...oneFloor.paths, { id: "v", floorId: "u", points: UPSTAIRS.map(spot) }],
  connectors: [{ id: "s", kind: "stairs", name: "Stairs", stops: ["g", "u"].map(floorId => ({ floorId, ...spot([30, 20]) })) }],
};

/** Random numbers that are the same in every run. */
function randomNumbers(seed: number) {
  let state = seed;
  const uniform = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

let watches: Map<number, PositionCallback>;
let clock = 0;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const dot = (): Meters => {
  const { position } = shown.props as MapProps;
  if (!position) throw new Error("There is no dot on the map");
  return [position.lng * METERS, position.lat * METERS];
};

/** A phone whose GPS errors drift slowly, as they do between walls, instead of jumping around the true position. */
function phone({ accuracy, seed }: { accuracy: number | null; seed: number }) {
  const random = randomNumbers(seed);
  // Browsers report the radius that holds the true position in 95 % of cases; for two axes that is 2.45 deviations.
  const deviation = (accuracy ?? 0) / 2.45;
  let error: Meters = [random() * deviation, random() * deviation];
  return {
    fix: (at: Meters) => {
      if (accuracy === null) return;
      error = [error[0] * 0.9 + random() * deviation * 0.436, error[1] * 0.9 + random() * deviation * 0.436];
      vi.setSystemTime(clock);
      const { lat, lng } = toEarth([at[0] + error[0], at[1] + error[1]]);
      const position = { coords: { latitude: lat, longitude: lng, accuracy, speed: null, heading: null }, timestamp: clock } as unknown as GeolocationPosition;
      act(() => { for (const report of [...watches.values()]) report(position); });
    },
    shake: (phase: number) => {
      const event = new Event("devicemotion");
      Object.defineProperties(event, {
        timeStamp: { value: clock },
        accelerationIncludingGravity: { value: { x: 0, y: 0, z: 9.81 + 3 * Math.sin(2 * Math.PI * phase) + random() * 0.2 } },
      });
      window.dispatchEvent(event);
    },
  };
}

/** Walks at 1.3 m/s, with 50 motion events and one GPS position per second. Returns how far off the dot was. */
function walk(device: ReturnType<typeof phone>, points: Meters[], stride: number) {
  const errors: number[] = [];
  let ticks = 0;
  let walked = 0;
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1], points[index]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let along = 0; along < length; along += 1.3 / 50) {
      clock += 20;
      walked += 1.3 / 50;
      act(() => device.shake(walked / stride));
      if (++ticks % 50) continue;
      const at: Meters = [a[0] + (b[0] - a[0]) * along / length, a[1] + (b[1] - a[1]) * along / length];
      device.fix(at);
      errors.push(Math.hypot(dot()[0] - at[0], dot()[1] - at[1]));
    }
  }
  return { mean: errors.reduce((sum, value) => sum + value, 0) / errors.length, worst: Math.max(...errors), last: errors[errors.length - 1] };
}

function Page({ map }: { map: VenueMap }) {
  const [here, setHere] = useState<Here | null>(null);
  return <AttendeeVenueMap eventId={7} map={map} selectedId="panel" onSelect={() => {}} here={here} onHere={setHere} sessions={[]} />;
}

beforeEach(() => {
  watches = new Map();
  clock = 1000;
  let id = 0;
  const geolocation = { watchPosition: (report: PositionCallback) => { watches.set(++id, report); return id; }, clearWatch: (watch: number) => watches.delete(watch) };
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { geolocation }));
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Finds the visitor at the entrance and starts the route. */
async function begin(map: VenueMap, device: ReturnType<typeof phone>) {
  render(<Page map={map} />);
  click("Route");
  await act(async () => {});
  // Passes the check that the visitor is in the venue, and is the start of the route.
  device.fix(WALK[0]);
  if (map.floors.length > 1) {
    click("Ground floor");
    device.fix(WALK[0]);
  }
  act(() => { vi.advanceTimersByTime(6000); });
  click("Start");
}

const SEEDS = [1, 2, 3].map(seed => seed * 7919);
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe("a simulated walk", () => {
  it("uses maps that organizers can save", () => {
    for (const map of [oneFloor, twoFloors]) expect(VenueMapSchema.safeParse(map).success).toBe(true);
  });

  // Nobody taps "Done, next step" here: GPS has to notice the turn.
  it.each([[5, 3, 8], [10, 4, 12], [15, 5, 15]])("keeps the dot near the visitor with GPS that is accurate to %i m", async (accuracy, mean, worst) => {
    // Short and long legs, while the app assumes 0.7 m per step.
    const results: ReturnType<typeof walk>[] = [];
    for (const [stride, seed] of [0.55, 0.85].flatMap(stride => SEEDS.map(seed => [stride, seed]))) {
      const device = phone({ accuracy, seed });
      await begin(oneFloor, device);
      const result = walk(device, WALK, stride);
      expect(screen.getByRole("button", { name: "I'm there" })).toBeTruthy();
      cleanup();
      results.push(result);
    }
    expect(average(results.map(result => result.mean))).toBeLessThan(mean);
    expect(Math.max(...results.map(result => result.worst))).toBeLessThan(worst);
  });

  it("stops at the turn if GPS gets too weak, and goes on after a tap", async () => {
    const device = phone({ accuracy: 25, seed: SEEDS[0] });
    await begin(oneFloor, device);
    walk(device, WALK, 0.7);
    expect(Math.hypot(dot()[0] - 30, dot()[1] + 20)).toBeLessThan(1);
    click("Done, next step");
    expect(screen.getByRole("button", { name: "I'm there" })).toBeTruthy();
  });

  it("waits at the stairs for the visitor and follows them on the next floor", async () => {
    const device = phone({ accuracy: 8, seed: SEEDS[0] });
    await begin(twoFloors, device);
    walk(device, WALK, 0.7);
    // Waiting around at the stairs must not change the floor.
    for (let count = 0; count < 60; count++) device.fix([30, 20]);
    expect((shown.props as MapProps).viewKey).toBe("g");
    click("I'm on Floor 1");
    expect((shown.props as MapProps).viewKey).toBe("u");
    const upstairs = walk(device, UPSTAIRS, 0.7);
    expect(upstairs.mean).toBeLessThan(5);
    expect(upstairs.last).toBeLessThan(8);
    click("I'm there");
    expect(screen.getByRole("status").textContent).toMatch(/arrived|here/i);
  });
});
