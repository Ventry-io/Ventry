import type { VenueMap } from "@/types/schemas/event/venue-map";
import { closestOnSegment, type IndoorRoute, type Local, lengthOf, toLocal } from "./indoor";
import type { Point } from "./navigation";

export type GpsFix = Point & { accuracy: number };
/** `outside` is the distance to the floor plan in meters, 0 on the plan. */
export type GpsSpot = { floorId: string; x: number; y: number; at: Local; accuracy: number; outside: number };
export type GpsReference = {
  locate: (fix: GpsFix, floorId: string) => GpsSpot | null;
  /** The other way round: where a spot of the plan is on the earth. */
  toEarth: (floorId: string, spot: { x: number; y: number }) => Point;
};
export type GpsState =
  | { state: "none" | "direction" | "close" | "mismatch"; reference: null; planMeters?: number; earthMeters?: number }
  | { state: "ready"; reference: GpsReference; planMeters?: number; earthMeters?: number };

/** Two points closer together than this say too little about the direction of the plan. */
const MIN_POINT_DISTANCE = 10;
/** Worse fixes could be anywhere in the building. */
export const MAX_START_ACCURACY = 30;
const MAX_WALKING_ACCURACY = 15;
/** Part of the gap to the GPS position that every fix closes. In walk-simulation.test.tsx, 0.1 halves the error; more follows GPS noise. */
const GPS_PULL = 0.1;

const METERS_PER_DEGREE = 40_075_017 / 360;
const RAD = Math.PI / 180;

/** What to add to a position on one floor to get the same position on another floor. Plans can show different sections, but a shaft is in one place. */
function floorOffset(map: VenueMap, floorId: string, baseId: string): Local {
  if (floorId === baseId) return [0, 0];
  const shared = map.connectors.filter(({ stops }) => [floorId, baseId].every(id => stops.some(stop => stop.floorId === id)));
  const connector = shared.find(({ kind }) => kind === "elevator") ?? shared[0];
  const at = (id: string) => {
    const [stop, floor] = [connector?.stops.find(item => item.floorId === id), map.floors.find(item => item.id === id)];
    return stop && floor ? toLocal(floor, stop) : [0, 0];
  };
  const [from, to] = [at(floorId), at(baseId)];
  return [to[0] - from[0], to[1] - from[1]];
}

/** Places the building on the earth: one GPS point and the direction of the plan, or two GPS points. */
export function gpsState(map: VenueMap): GpsState {
  const points = map.gps?.points ?? [];
  const [first, second] = points;
  if (!map.gps || !first) return { state: "none", reference: null };
  const base = first.floorId;
  const onPlan = (floorId: string, spot: { x: number; y: number }): Local => {
    const floor = map.floors.find(({ id }) => id === floorId);
    const [at, offset] = [floor ? toLocal(floor, spot) : [0, 0], floorOffset(map, floorId, base)];
    return [at[0] + offset[0], at[1] + offset[1]];
  };
  const east = METERS_PER_DEGREE * Math.cos(first.lat * RAD);
  const onEarth = ({ lat, lng }: Point): Local => [(lng - first.lng) * east, (lat - first.lat) * METERS_PER_DEGREE];

  let rotation = map.gps.rotation;
  let [plan, earth] = [onPlan(base, first), [0, 0] as Local];
  let distances = {};
  if (second) {
    const [planEnd, earthEnd] = [onPlan(second.floorId, second), onEarth(second)];
    const [planLine, earthLine] = [[planEnd[0] - plan[0], planEnd[1] - plan[1]], earthEnd];
    const [planMeters, earthMeters] = [Math.hypot(planLine[0], planLine[1]), Math.hypot(earthLine[0], earthLine[1])];
    distances = { planMeters, earthMeters };
    if (Math.min(planMeters, earthMeters) < MIN_POINT_DISTANCE) return { state: "close", reference: null, ...distances };
    // More than a wrong plan width: one of the coordinates is wrong.
    if (Math.max(planMeters / earthMeters, earthMeters / planMeters) > 2) return { state: "mismatch", reference: null, ...distances };
    rotation = (Math.atan2(earthLine[0], earthLine[1]) - Math.atan2(planLine[0], planLine[1])) / RAD;
    // The middle spreads a small error over both ends.
    plan = [(plan[0] + planEnd[0]) / 2, (plan[1] + planEnd[1]) / 2];
    earth = [earthEnd[0] / 2, earthEnd[1] / 2];
  }
  if (rotation === null) return { state: "direction", reference: null };

  const [sin, cos] = [Math.sin(rotation * RAD), Math.cos(rotation * RAD)];
  return {
    state: "ready", ...distances,
    reference: {
      toEarth: (floorId, spot) => {
        const at = onPlan(floorId, spot);
        const [right, up] = [at[0] - plan[0], at[1] - plan[1]];
        return {
          lat: first.lat + (earth[1] + up * cos - right * sin) / METERS_PER_DEGREE,
          lng: first.lng + (earth[0] + right * cos + up * sin) / east,
        };
      },
      locate: (fix, floorId) => {
        const floor = map.floors.find(({ id }) => id === floorId);
        if (!floor) return null;
        const at = onEarth(fix);
        const [e, n] = [at[0] - earth[0], at[1] - earth[1]];
        const offset = floorOffset(map, floorId, base);
        const [right, up] = [plan[0] + e * cos - n * sin - offset[0], plan[1] + e * sin + n * cos - offset[1]];
        const [halfWidth, halfDepth] = [floor.widthMeters / 2, floor.widthMeters * floor.aspect / 2];
        const inside: Local = [Math.max(-halfWidth, Math.min(halfWidth, right)), Math.max(-halfDepth, Math.min(halfDepth, up))];
        return {
          floorId, at: inside, accuracy: fix.accuracy, outside: Math.hypot(right - inside[0], up - inside[1]),
          x: Math.min(1, Math.max(0, inside[0] / floor.widthMeters + 0.5)), y: Math.min(1, Math.max(0, 0.5 - inside[1] / (halfDepth * 2))),
        };
      },
    },
  };
}

/** The closest spot on a walkway within the accuracy. Otherwise every route would begin with a turn onto the walkway. */
export function snapToWalkway(map: VenueMap, { floorId, x, y, at, accuracy }: GpsSpot) {
  const floor = map.floors.find(({ id }) => id === floorId);
  let best = { x, y, gap: accuracy };
  for (const path of floor ? map.paths.filter(item => item.floorId === floorId) : []) {
    for (let index = 1; floor && index < path.points.length; index++) {
      const near = closestOnSegment(at, toLocal(floor, path.points[index - 1]), toLocal(floor, path.points[index]));
      const gap = Math.hypot(near[0] - at[0], near[1] - at[1]);
      if (gap < best.gap) best = { x: near[0] / floor.widthMeters + 0.5, y: 0.5 - near[1] / (floor.widthMeters * floor.aspect), gap };
    }
  }
  return { x: best.x, y: best.y };
}

/**
 * Pulls the progress that counted steps suggest towards a GPS position, and at least into its accuracy. Passes turns, but never
 * stairs, elevators or the destination, and never goes back behind a turn. Null if nothing changes.
 */
export function gpsProgress(route: IndoorRoute, done: number, walked: number, { floorId, at, accuracy, outside }: GpsSpot) {
  if (accuracy > MAX_WALKING_ACCURACY || outside > accuracy || route.maneuvers[done]?.floorId !== floorId) return null;
  const change = route.maneuvers.findIndex((maneuver, index) => index >= done && maneuver.connector);
  const legs = route.maneuvers.slice(done, change < 0 ? undefined : change + 1);
  let [passed, along, gap] = [0, 0, Number.POSITIVE_INFINITY];
  for (const { points } of legs) {
    for (let index = 1; index < points.length; index++) {
      const [a, b] = [points[index - 1], points[index]];
      const near = closestOnSegment(at, a, b);
      const away = Math.hypot(near[0] - at[0], near[1] - at[1]);
      if (away < gap) [along, gap] = [passed + lengthOf([a, near]), away];
      passed += lengthOf([a, b]);
    }
  }
  // Not on this route.
  if (gap > accuracy + 5) return null;
  let next = Math.max(0, along - accuracy, Math.min(along + accuracy, walked + (along - walked) * GPS_PULL));
  if (Math.abs(next - walked) < 0.01) return null;
  let index = 0;
  while (index < legs.length - 1 && next >= legs[index].meters) next -= legs[index++].meters;
  return { done: done + index, walked: Math.min(next, legs[index].meters) };
}
