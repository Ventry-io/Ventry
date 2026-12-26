import { afterEach, describe, expect, it, vi } from "vitest";
import { compassHeading, directRoute, fetchWalkingRoute, formatDuration, formatGuidance, nextStep, parseRoute, progressOn, remaining, routeAhead, routeLength } from "./navigation";

// 0.001° latitude is about 111 m. The path runs north, then east.
const from = { lat: 0, lng: 0 };
const to = { lat: 0.0021, lng: 0.002 };
const step = (type: string, coordinates: number[][], extra = {}, name = "") => ({ name, duration: 100, geometry: { coordinates }, maneuver: { type, ...extra } });
const response = {
  routes: [{ legs: [{ steps: [
    step("depart", [[0, 0.0001], [0, 0.002]], {}, "Main Street"),
    step("turn", [[0, 0.002], [0.001, 0.002]], { modifier: "right" }, "Side Street"),
    step("new name", [[0.001, 0.002], [0.002, 0.002]], { modifier: "straight" }, "Other Street"),
    step("arrive", [[0.002, 0.002], [0.002, 0.002]]),
  ] }] }],
};
const route = parseRoute(response, from, to);

afterEach(() => vi.unstubAllGlobals());

describe("parseRoute", () => {
  it("joins the steps into one line that starts and ends at the real points", () => {
    expect(route.line).toEqual([[0, 0], [0, 0.0001], [0, 0.002], [0.001, 0.002], [0.002, 0.002], [0.002, 0.0021]]);
    expect(routeLength(route)).toBeCloseTo(456, -1);
    expect(route.startGap).toBeCloseTo(11, 0);
    expect(route.endGap).toBeCloseTo(11, 0);
  });

  it("describes turns and leaves out steps that need no action", () => {
    expect(route.steps.map(item => item.instruction)).toEqual(["Start on Main Street", "Turn right onto Side Street", "Walk to your destination"]);
    expect(route.steps[1].at).toBeCloseTo(222, 0);
  });

  it("points straight at the destination when the nearest paths are further away than it is", () => {
    const near = { lat: 0, lng: 0.0004 };
    const outside = { routes: [{ legs: [{ steps: [step("depart", [[0, 0.001], [0.0004, 0.001]]), step("arrive", [[0.0004, 0.001]])] }] }] };
    expect(parseRoute(outside, from, near)).toEqual(directRoute(from, near));
  });

  it.each([[{}], [{ code: "NoRoute", routes: [] }], [{ routes: [{ legs: [{ steps: [step("depart", [[0, 999]])] }] }] }]])("rejects a broken answer", broken => {
    expect(() => parseRoute(broken, from, to)).toThrow();
  });
});

describe("fetchWalkingRoute", () => {
  it("asks the routing server only when the destination is not next to the visitor", async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json(response));
    vi.stubGlobal("fetch", fetchMock);
    const { signal } = new AbortController();
    expect((await fetchWalkingRoute(from, { lat: 0.0001, lng: 0 }, signal)).steps).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await fetchWalkingRoute(from, to, signal)).toEqual(route);
    expect(fetchMock.mock.calls[0][0]).toContain("/foot/0.000000,0.000000;0.002000,0.002100?");
  });
});

describe("progress", () => {
  it("finds the spot on the route, the distance to it and its direction", () => {
    const progress = progressOn(route, { lat: 0.001, lng: 0.0001 });
    expect(progress.along).toBeCloseTo(111, 0);
    expect(progress.offRoute).toBeCloseTo(11, 0);
    expect(progress.snapped.lng).toBeCloseTo(0, 9);
    expect(progress.bearing).toBeCloseTo(0, 5);
    expect(progressOn(route, { lat: 0.002, lng: 0.0015 }).bearing).toBeCloseTo(90, 5);
  });

  it("moves on to the next instruction once a turn is reached", () => {
    expect(nextStep(route, 100)?.instruction).toBe("Turn right onto Side Street");
    expect(nextStep(route, 230)?.direction).toBe("arrive");
    expect(nextStep(route, 450)).toBeNull();
  });

  it("shrinks the remaining distance, time and line", () => {
    const length = routeLength(route);
    expect(remaining(route, length / 2).seconds).toBeCloseTo(route.duration / 2, 5);
    expect(remaining(route, length + 5).meters).toBe(0);
    const start = routeAhead(route, 0);
    expect(start.solid).toHaveLength(4);
    expect(start.dashed).toHaveLength(2);
    const later = routeAhead(route, 300);
    expect(later.solid).toHaveLength(3);
    expect(later.dashed).toHaveLength(1);
    expect(routeAhead(route, length)).toEqual({ solid: [], dashed: [] });
    expect(routeAhead(directRoute(from, to), 0)).toMatchObject({ solid: [], dashed: [[[0, 0], [0.002, 0.0021]]] });
  });
});

it("formats walking time and guidance distances", () => {
  expect(formatDuration(10)).toBe("1 min");
  expect(formatDuration(3900)).toBe("1 h 5 min");
  expect(formatGuidance(3)).toBe("10 m");
  expect(formatGuidance(47)).toBe("50 m");
  expect(formatGuidance(1500)).toBe("1.5 km");
});

it("reads the compass flat, upright and in landscape", () => {
  expect(compassHeading(270, 0, 0, 0)).toBeCloseTo(90);
  expect(compassHeading(270, 90, 0, 0)).toBeCloseTo(90);
  expect(compassHeading(270, 45, 0, 0)).toBeCloseTo(90);
  // Turned counter-clockwise: the device's top points west, the top of the screen north.
  expect(compassHeading(90, 0, 0, 90)).toBeCloseTo(0);
});
