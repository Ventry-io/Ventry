import { describe, expect, it } from "vitest";
import { emptyVenueMap, normalizeVenueMap, type VenueMap } from "@/types/schemas/event/venue-map";
import { gpsProgress, gpsState } from "./gps";
import type { IndoorRoute, Maneuver } from "./indoor";

const METERS = 40_075_017 / 360;
const origin = { lat: 52, lng: 13 };
/** A position some meters east and north of the origin. */
const earth = (east: number, north: number) => ({ lat: origin.lat + north / METERS, lng: origin.lng + east / METERS / Math.cos(origin.lat * Math.PI / 180) });
const floor = (id: string, widthMeters = 100) => ({ id, name: id, url: null, widthMeters, aspect: 1 });
const point = (id: string, x: number, y: number, at = origin, floorId = "g") => ({ id, floorId, x, y, ...at });
const map = (gps: VenueMap["gps"], extra: Partial<VenueMap> = {}): VenueMap => ({ ...emptyVenueMap(), floors: [floor("g")], gps, ...extra });
const locate = (venue: VenueMap, east: number, north: number, floorId = "g") => {
  const spot = gpsState(venue).reference?.locate({ ...earth(east, north), accuracy: 5 }, floorId);
  return spot && { x: Math.round(spot.x * 1000) / 1000, y: Math.round(spot.y * 1000) / 1000, outside: Math.round(spot.outside) };
};

describe("gpsState", () => {
  it("needs a direction if there is only one point", () => {
    expect(gpsState(map(null)).state).toBe("none");
    expect(gpsState(map({ rotation: null, points: [point("a", 0.5, 0.5)] })).state).toBe("direction");
  });

  it("places the plan with one point and a direction", () => {
    const north = map({ rotation: 0, points: [point("a", 0, 1)] });
    expect(locate(north, 30, 20)).toEqual({ x: 0.3, y: 0.8, outside: 0 });
    // The top edge points east, so walking east is walking up on the plan.
    const east = map({ rotation: 90, points: [point("a", 0.5, 0.5)] });
    expect(locate(east, 30, 0)).toEqual({ x: 0.5, y: 0.2, outside: 0 });
    expect(locate(east, 0, 30)).toEqual({ x: 0.2, y: 0.5, outside: 0 });
    expect(locate(east, 90, 0)).toEqual({ x: 0.5, y: 0, outside: 40 });
  });

  it("works out the direction from two points", () => {
    // 60 m to the right on the plan is 60 m north on the earth: the top edge points west.
    const two = map({ rotation: 0, points: [point("a", 0.2, 0.5), point("b", 0.8, 0.5, earth(0, 60))] });
    expect(locate(two, 0, 30)).toEqual({ x: 0.5, y: 0.5, outside: 0 });
    expect(locate(two, -20, 60)).toEqual({ x: 0.8, y: 0.3, outside: 0 });
  });

  it("finds the same spot on the earth again", () => {
    const { reference } = gpsState(map({ rotation: 30, points: [point("a", 0.2, 0.7)] }));
    const spot = reference?.locate({ ...earth(12, 25), accuracy: 5 }, "g");
    const back = spot && reference?.toEarth("g", spot);
    expect(back?.lat).toBeCloseTo(earth(12, 25).lat, 8);
    expect(back?.lng).toBeCloseTo(earth(12, 25).lng, 8);
  });

  it("rejects points that are too close together or do not fit the plan", () => {
    const second = (at: { lat: number; lng: number }, x: number) => gpsState(map({ rotation: 0, points: [point("a", 0.2, 0.5), point("b", x, 0.5, at)] })).state;
    expect(second(earth(5, 0), 0.25)).toBe("close");
    expect(second(earth(500, 0), 0.8)).toBe("mismatch");
  });

  it("lines up floors of different size by their elevator", () => {
    const venue = map({ rotation: 0, points: [point("a", 0.5, 0.5)] }, {
      floors: [floor("g"), floor("u", 50)],
      connectors: [{ id: "e", kind: "elevator", name: "Elevator", stops: [{ floorId: "g", x: 0.9, y: 0.5 }, { floorId: "u", x: 0.5, y: 0.5 }] }],
    });
    expect(locate(venue, 40, 0, "u")).toEqual({ x: 0.5, y: 0.5, outside: 0 });
  });
});

it("keeps maps that were saved before GPS points existed", () => {
  const { gps: _, ...old } = map(null);
  expect(normalizeVenueMap(old)).toEqual(map(null));
});

describe("gpsProgress", () => {
  const leg = (points: [number, number][], extra: Partial<Maneuver> = {}): Maneuver =>
    ({ instruction: "", direction: "left", floorId: "g", points, meters: 40, seconds: 0, ...extra });
  // 40 m east, 40 m north to the stairs, then a leg on the upper floor.
  const route: IndoorRoute = { maneuvers: [leg([[0, 0], [40, 0]]), leg([[40, 0], [40, 40]], { connector: "stairs" }), leg([[40, 40], [0, 40]], { floorId: "u" })] };
  const at = (x: number, y: number, accuracy = 5) => ({ floorId: "g", x: 0, y: 0, at: [x, y] as [number, number], accuracy, outside: 0 });

  it("closes a tenth of a small gap, so that noise does not make the dot jump", () => {
    expect(gpsProgress(route, 0, 18, at(20, 2))?.walked).toBeCloseTo(18.2);
    expect(gpsProgress(route, 0, 20, at(20, 2))).toBeNull();
  });
  it("moves the progress into the range that GPS allows", () => {
    expect(gpsProgress(route, 0, 5, at(20, 2))).toEqual({ done: 0, walked: 15 });
    expect(gpsProgress(route, 0, 38, at(20, 2))).toEqual({ done: 0, walked: 25 });
  });
  it("passes a turn, but not the stairs", () => {
    expect(gpsProgress(route, 0, 38, at(40, 20))).toEqual({ done: 1, walked: 15 });
    expect(gpsProgress(route, 1, 10, at(38, 60, 25))).toBeNull();
    expect(gpsProgress(route, 1, 10, at(40, 40))).toEqual({ done: 1, walked: 35 });
  });
  it("ignores positions that are inexact, off the route or on another floor", () => {
    expect(gpsProgress(route, 0, 5, at(30, 0, 20))).toBeNull();
    expect(gpsProgress(route, 0, 5, at(20, 30))).toBeNull();
    expect(gpsProgress(route, 2, 5, at(20, 0))).toBeNull();
  });
});
