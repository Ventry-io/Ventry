import { describe, expect, it } from "vitest";
import { emptyVenueMap, type VenueBoundary } from "@/types/schemas/event/venue-map";
import { crossesItself, hasNavigation, metersFrom, pointAt, presenceArea, presenceOf } from "./presence";

const CENTER = { lat: 52.5163, lng: 13.3777 };
// Written out again on purpose, so a mistake in the code under test does not hide itself. One degree is 111,319.5 m.
const at = (east: number, north: number) => ({ lat: CENTER.lat + north / 111_319.5, lng: CENTER.lng + east / (111_319.5 * Math.cos(52.5163 * Math.PI / 180)) });
const box = (id: string, west: number, south: number, east: number, north: number) => ({ id, points: [at(west, south), at(east, south), at(east, north), at(west, north)] });
const venue: VenueBoundary = { confirmed: true, areas: [box("v", -50, -30, 50, 30)], excluded: [] };
const check = (boundary: VenueBoundary, east: number, north: number, accuracy = 5) => {
  const area = presenceArea(boundary);
  if (!area) throw new Error("no area");
  return presenceOf(area, { ...at(east, north), accuracy });
};

describe("presence in a venue of 100 x 60 m", () => {
  it("decides only if the whole circle lies on one side", () => {
    expect(check(venue, 0, 0)).toBe("inside");
    expect(check(venue, 80, 0)).toBe("outside");
    expect(check(venue, 49, 0, 8)).toBe("unclear");
    expect(check(venue, 54, 0, 8)).toBe("unclear");
    expect(check(venue, 0, 0, 500)).toBe("unclear");
  });

  it("counts a cut-out as outside", () => {
    const boundary = { ...venue, excluded: [box("x", 10, -20, 40, 20)] };
    expect(check(boundary, 25, 0)).toBe("outside");
    expect(check(boundary, 12, 0)).toBe("unclear");
    expect(check(boundary, -20, 0)).toBe("inside");
  });

  it("joins adjoining and overlapping buildings, and keeps the gap between separate ones outside", () => {
    expect(check({ ...venue, areas: [box("a", -50, -30, 0, 30), box("b", 0, -30, 50, 30)] }, 0, 0, 8)).toBe("inside");
    expect(check({ ...venue, areas: [box("a", -50, -30, 5, 30), box("b", -5, -30, 50, 30)] }, 0, 0, 8)).toBe("inside");
    const separate = { ...venue, areas: [box("a", -50, -30, -20, 30), box("b", 20, -30, 50, 30)] };
    expect([-35, 0, 35].map(east => check(separate, east, 0))).toEqual(["inside", "outside", "inside"]);
  });

  it("does not use broken measurements", () => {
    const area = presenceArea(venue);
    if (!area) throw new Error("no area");
    for (const fix of [{ ...CENTER, accuracy: Number.NaN }, { ...CENTER, accuracy: -1 }, { lat: 95, lng: 13, accuracy: 5 }, { lat: Number.NaN, lng: 13, accuracy: 5 }]) {
      expect(presenceOf(area, fix)).toBe("invalid");
    }
  });

  it("needs a confirmed boundary whose lines do not cross", () => {
    expect(presenceArea(null)).toBeNull();
    expect(presenceArea({ ...venue, confirmed: false })).toBeNull();
    const bowTie = [at(-50, -30), at(50, 30), at(50, -30), at(-50, 30)];
    expect(crossesItself(bowTie)).toBe(true);
    expect(crossesItself(venue.areas[0].points)).toBe(false);
    expect(presenceArea({ ...venue, areas: [{ id: "v", points: bowTie }] })).toBeNull();
  });

  it("needs walkways too, an address or GPS point is not enough", () => {
    const map = { ...emptyVenueMap(), gps: { rotation: 0, points: [{ id: "p", floorId: "g", x: 0.5, y: 0.5, ...CENTER }] } };
    const paths = [{ id: "w", floorId: "g", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] }];
    expect(hasNavigation({ ...map, paths })).toBe(false);
    expect(hasNavigation({ ...map, boundary: venue })).toBe(false);
    expect(hasNavigation({ ...map, boundary: venue, paths })).toBe(true);
  });

  it("converts meters to coordinates and back", () => {
    const point = pointAt(CENTER, [80, -20]);
    expect(point.lat).toBeCloseTo(at(80, -20).lat, 7);
    expect(point.lng).toBeCloseTo(at(80, -20).lng, 7);
    expect(metersFrom(CENTER, point)[0]).toBeCloseTo(80, 6);
    expect(metersFrom({ lat: 0, lng: 179.9999 }, { lat: 0, lng: -179.9999 })[0]).toBeCloseTo(22.26, 1);
  });
});
