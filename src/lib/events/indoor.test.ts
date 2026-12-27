import { describe, expect, it } from "vitest";
import { emptyVenueMap, type VenueMap } from "@/types/schemas/event/venue-map";
import { calibrateStride, createStepCounter, findIndoorRoute, indoorLines, indoorPosition, indoorRemaining, moveCorner, pointToSpot, roomAt, roomCenter, roomShape, spotToPoint, unreachableLocations } from "./indoor";

const floor = (id: string, name: string) => ({ id, name, url: null, widthMeters: 100, aspect: 1 });
const place = (id: string, floorId: string, x: number, y: number) => ({ id, name: id, description: "", floorId, x, y });
// 100 m x 100 m. Ground: corridor along y=0.5, side corridor up at x=0.5. Upper floor: corridor along y=0.5.
const hotel: VenueMap = {
  ...emptyVenueMap(),
  floors: [floor("g", "Ground floor"), floor("u", "Floor 1")],
  locations: [place("Lobby", "g", 0.1, 0.5), place("Registration", "g", 0.5, 0.55), place("Bar", "g", 0.5, 0.1), place("Panel", "u", 0.3, 0.46)],
  paths: [
    { id: "a", floorId: "g", points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }] },
    // Ends 1 m before the corridor: still connected.
    { id: "b", floorId: "g", points: [{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.49 }] },
    { id: "c", floorId: "u", points: [{ x: 0.1, y: 0.5 }, { x: 0.95, y: 0.5 }] },
  ],
  connectors: [
    { id: "s", kind: "stairs", name: "Main stairs", stops: [{ floorId: "g", x: 0.7, y: 0.5 }, { floorId: "u", x: 0.7, y: 0.5 }] },
    { id: "e", kind: "elevator", name: "Elevator", stops: [{ floorId: "g", x: 0.9, y: 0.5 }, { floorId: "u", x: 0.9, y: 0.5 }] },
  ],
};
const at = (id: string) => hotel.locations.find(location => location.id === id) as VenueMap["locations"][number];
const route = (from: string, to: string, stepFree = false, map = hotel) => findIndoorRoute(map, at(from), at(to), stepFree);
const texts = (result: ReturnType<typeof route>) => result?.maneuvers.map(({ instruction, meters }) => `${Math.round(meters)} m: ${instruction}`);

describe("findIndoorRoute", () => {
  it("follows walkways and names landmarks at turns", () => {
    expect(texts(route("Lobby", "Bar"))).toEqual(["40 m: Turn left at Registration", "40 m: Bar is here"]);
  });

  it("changes floors and says on which side the room is", () => {
    expect(texts(route("Lobby", "Panel"))).toEqual(["60 m: Take Main stairs up to Floor 1", "44 m: Panel is on your right"]);
    expect(route("Panel", "Lobby")?.maneuvers.map(step => step.direction)).toContain("down");
  });

  it("joins a turn with whatever follows within a few steps", () => {
    const connectors = [{ ...hotel.connectors[0], stops: [{ floorId: "g", x: 0.5, y: 0.47 }, { floorId: "u", x: 0.5, y: 0.5 }] }];
    const found = route("Lobby", "Panel", false, { ...hotel, connectors });
    expect(texts(found)?.[0]).toBe("43 m: Turn left at Registration, then take Main stairs up to Floor 1");
    expect(found?.maneuvers[0]).toMatchObject({ direction: "up", connector: "stairs", seconds: 20 });
    expect(found?.maneuvers).toHaveLength(2);
  });

  it("uses only elevators for a step-free route", () => {
    expect(texts(route("Lobby", "Panel", true))?.[0]).toBe("80 m: Take the elevator up to Floor 1");
    expect(route("Lobby", "Panel", true, { ...hotel, connectors: hotel.connectors.slice(0, 1) })).toBeNull();
  });

  it("points straight at the place on a floor without walkways, and finds nothing between separate walkways", () => {
    expect(texts(route("Lobby", "Bar", false, { ...hotel, paths: [] }))).toEqual(["57 m: Bar is here"]);
    const split = [hotel.paths[0], { ...hotel.paths[1], points: [{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.4 }] }];
    expect(route("Lobby", "Bar", false, { ...hotel, paths: split })).toBeNull();
  });
});

describe("calibrateStride", () => {
  it("moves halfway to the measured step length", () => {
    expect(calibrateStride(0.7, 30, 60)).toBeCloseTo(0.6);
    expect(calibrateStride(0.7, 27, 30)).toBeCloseTo(0.8);
  });

  it("ignores short parts, a phone without step counting and turns confirmed without walking", () => {
    for (const [meters, steps] of [[5, 10], [30, 0], [30, 2], [30, 200]]) expect(calibrateStride(0.7, meters, steps)).toBe(0.7);
  });
});

describe("walkways drawn one by one", () => {
  const box = (id: string, left: number, top: number, right: number, bottom: number) => ({
    id: `room-${id}`, floorId: "g", name: id, locationId: id as string | null,
    points: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }], doors: [],
  });
  const lobby = place("Lobby", "g", 0.5, 0.5);
  const [one, two] = [place("Panel 1", "g", 0.9, 0.5), place("Panel 2", "g", 0.1, 0.5)];
  const walkway = (id: string, ...points: [number, number][]) => ({ id, floorId: "g", points: points.map(([x, y]) => ({ x, y })) });
  const map = (paths: VenueMap["paths"], rooms = [box("Lobby", 0.4, 0.4, 0.6, 0.6)]): VenueMap => ({ ...hotel, connectors: [], locations: [lobby, one, two], rooms, paths });
  const steps = (venue: VenueMap, from = one, to = two) => findIndoorRoute(venue, from, to)?.maneuvers.reduce((sum, { meters }) => sum + meters, 0);

  it("connects a walkway that starts at the corner of another one", () => {
    const venue = map([walkway("a", [0.5, 0.5], [0.5, 0.2], [0.9, 0.2]), walkway("b", [0.5, 0.2], [0.1, 0.2])]);
    expect(unreachableLocations(venue)).toEqual([]);
    expect(texts(findIndoorRoute(venue, lobby, two))?.[0]).toBe("30 m: Turn left");
  });

  it("connects walkways that end at different walls of one room", () => {
    const venue = map([walkway("a", [0.59, 0.5], [0.9, 0.5]), walkway("b", [0.39, 0.5], [0.1, 0.5])]);
    expect(unreachableLocations(venue)).toEqual([]);
    expect(steps(venue)).toBeCloseTo(80);
    expect(steps(venue, lobby)).toBeCloseTo(40);
    expect(steps(venue, lobby, one)).toBeCloseTo(40);
  });

  it("does not lead through a room that visitors cannot enter", () => {
    const venue = map([walkway("a", [0.6, 0.5], [0.9, 0.5]), walkway("b", [0.4, 0.5], [0.1, 0.5])], [{ ...box("Lobby", 0.4, 0.4, 0.6, 0.6), locationId: null }]);
    expect(steps(venue)).toBeUndefined();
    expect(unreachableLocations(venue)).toHaveLength(1);
  });

  it("prefers a walkway around a room that is only a little longer", () => {
    const venue = map([walkway("a", [0.6, 0.5], [0.9, 0.5]), walkway("b", [0.4, 0.5], [0.1, 0.5]), walkway("c", [0.65, 0.5], [0.65, 0.45], [0.35, 0.45], [0.35, 0.5])]);
    expect(steps(venue)).toBeCloseTo(90);
  });
});

describe("rooms", () => {
  const room = (id: string, points: { x: number; y: number }[], floorId = "g") => ({ id, floorId, name: id, locationId: null, points, doors: [] });
  const hall = room("hall", roomShape([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }]));
  const booth = room("booth", roomShape([{ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 }]));

  it("finds the innermost room on the floor", () => {
    expect(roomAt([hall, booth], "g", { x: 0.25, y: 0.25 })?.id).toBe("booth");
    expect(roomAt([hall, booth], "g", { x: 0.4, y: 0.4 })?.id).toBe("hall");
    expect(roomAt([hall, booth], "g", { x: 0.6, y: 0.4 })).toBeNull();
    expect(roomAt([hall], "u", { x: 0.4, y: 0.4 })).toBeNull();
  });

  it("puts the center inside, for U shapes too", () => {
    expect(roomCenter(hall.points).x).toBeCloseTo(0.3);
    expect(roomCenter(hall.points).y).toBeCloseTo(0.3);
    const u = room("u", [[0, 0], [0.2, 0], [0.2, 0.8], [0.7, 0.8], [0.7, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => ({ x, y })));
    expect(roomAt([u], "g", roomCenter(u.points))?.id).toBe("u");
    // Not on the inner wall of an L.
    const l = [[0.65, 0.58], [0.98, 0.58], [0.98, 0.97], [0.85, 0.97], [0.85, 0.8], [0.65, 0.8]].map(([x, y]) => ({ x, y }));
    expect(roomCenter(l).y).toBeLessThan(0.74);
  });

  it("keeps rectangles rectangular when a corner moves", () => {
    expect(moveCorner(hall.points, 2, { x: 0.8, y: 0.6 })).toEqual(roomShape([{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.6 }]));
    const triangle = hall.points.slice(0, 3);
    expect(moveCorner(triangle, 0, { x: 0, y: 0 })).toEqual([{ x: 0, y: 0 }, ...triangle.slice(1)]);
  });
});

it("lists locations that are cut off", () => {
  expect(unreachableLocations(hotel)).toEqual([]);
  expect(unreachableLocations({ ...hotel, connectors: [] }).map(({ id }) => id)).toEqual(["Panel"]);
  expect(unreachableLocations(emptyVenueMap())).toEqual([]);
});

it("tracks position, line and remaining way per floor", () => {
  const found = route("Lobby", "Panel");
  if (!found) throw new Error("no route");
  const position = indoorPosition(found, 0, 25);
  expect(position.floorId).toBe("g");
  expect(position.at[0]).toBeCloseTo(-15);
  expect(position.bearing).toBeCloseTo(90);
  expect(indoorLines(found, 0, 25, "g")[0][0][0]).toBeCloseTo(-15);
  expect(indoorLines(found, 1, 0, "g")).toEqual([]);
  expect(indoorPosition(found, 1, 0)).toMatchObject({ floorId: "u" });
  expect(indoorRemaining(found, 0, 0).meters - indoorRemaining(found, 0, 25).meters).toBeCloseTo(25);
  expect(indoorRemaining(found, 2, 0).meters).toBe(0);
});

it("converts between plan spots and map points, and keeps points on the plan", () => {
  const plan = { ...floor("g", "G"), aspect: 0.5 };
  const spot = pointToSpot(plan, spotToPoint(plan, { x: 0.2, y: 0.9 }));
  expect(spot.x).toBeCloseTo(0.2);
  expect(spot.y).toBeCloseTo(0.9);
  expect(pointToSpot(plan, { lat: 1, lng: 1 })).toEqual({ x: 1, y: 0 });
});

it("counts walking steps but not a phone at rest", () => {
  const count = createStepCounter();
  let steps = 0;
  // 10 seconds at 2 steps per second, sampled at 50 Hz.
  for (let time = 0; time < 10_000; time += 20) if (count(9.81 + 2.5 * Math.sin(time / 500 * 2 * Math.PI), time)) steps++;
  expect(steps).toBeGreaterThanOrEqual(19);
  expect(steps).toBeLessThanOrEqual(21);
  const resting = createStepCounter();
  for (let time = 0; time < 5_000; time += 20) expect(resting(9.81 + 0.3 * Math.sin(time), time)).toBe(false);
});

describe("the work limit", () => {
  const line = (id: string, points: [number, number][]) => ({ id, floorId: "g", points: points.map(([x, y]) => ({ x, y })) });

  it("ends quickly for a small floor full of crowded walkways and overlapping rooms", () => {
    const noise = (seed: number) => Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
    const square = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const crowded: VenueMap = {
      ...hotel, connectors: [], floors: [{ ...floor("g", "Ground floor"), widthMeters: 1 }], locations: [at("Lobby"), at("Bar")],
      paths: Array.from({ length: 500 }, (_, path) => line(`p${path}`, Array.from({ length: 4 }, (_, index) => [noise(path * 8 + index), noise(path * 8 + index + 4)]))),
      rooms: Array.from({ length: 300 }, (_, index) => ({ id: `r${index}`, floorId: "g", name: "", locationId: "Lobby", points: square, doors: [] })),
    };
    const start = performance.now();
    unreachableLocations(crowded);
    findIndoorRoute(crowded, at("Lobby"), at("Bar"));
    // Took more than 20 seconds without the limit.
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("leaves room for a large hall with 1,960 walkway points", () => {
    // 28 aisles in each direction, 35 points each, all of them crossing.
    const steps = Array.from({ length: 35 }, (_, index) => index / 34);
    const aisles = Array.from({ length: 28 }, (_, index) => (index + 0.5) / 28);
    const hall: VenueMap = {
      ...hotel, connectors: [], floors: [{ ...floor("g", "Hall"), widthMeters: 300 }],
      locations: [place("A", "g", 0.01, aisles[0]), place("B", "g", 0.99, aisles[27])],
      paths: aisles.flatMap((aisle, index) => [line(`h${index}`, steps.map(step => [step, aisle])), line(`v${index}`, steps.map(step => [aisle, step]))]),
    };
    expect(unreachableLocations(hall)).toEqual([]);
    expect(findIndoorRoute(hall, hall.locations[0], hall.locations[1])).not.toBeNull();
  });
});
