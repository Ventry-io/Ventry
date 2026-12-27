import type { VenueBoundary, VenueMap } from "@/types/schemas/event/venue-map";
import { closestOnSegment, crossing, type Local } from "./indoor";
import type { Point } from "./navigation";

/**
 * Is a device inside the venue? Only the outline that the organizer confirmed counts, not a circle around the address.
 * Everything here works on real coordinates. The floor plans and routes have their own.
 */
export type Presence = "inside" | "outside" | "unclear" | "invalid";
export type DeviceFix = Point & { accuracy: number };

const METERS_PER_DEGREE = 40_075_017 / 360;
/** How far beside a line to look for what it separates. */
const SIDE_METERS = 0.01;

type Edge = [Local, Local];
type Ring = Local[];
export type PresenceArea = { origin: Point; areas: Ring[]; excluded: Ring[]; edges: Edge[] };

/** Meters east and north of `origin`. */
export const metersFrom = (origin: Point, { lat, lng }: Point): Local => [
  ((lng - origin.lng + 540) % 360 - 180) * METERS_PER_DEGREE * Math.cos(origin.lat * Math.PI / 180),
  (lat - origin.lat) * METERS_PER_DEGREE,
];
export const pointAt = (origin: Point, [east, north]: Local): Point => ({
  lat: origin.lat + north / METERS_PER_DEGREE,
  lng: origin.lng + east / (METERS_PER_DEGREE * Math.cos(origin.lat * Math.PI / 180)),
});

const gap = (a: Local, b: Local) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const edgesOf = (ring: Ring): Edge[] => ring.map((point, index) => [point, ring[(index + 1) % ring.length]]);

const contains = (ring: Ring, [x, y]: Local) => edgesOf(ring)
  .filter(([a, b]) => (a[1] > y) !== (b[1] > y) && x < a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])).length % 2 === 1;
const isAllowed = (areas: Ring[], excluded: Ring[], at: Local) => areas.some(ring => contains(ring, at)) && !excluded.some(ring => contains(ring, at));

/** A line that crosses itself has no clear inside. */
export function crossesItself(points: Point[]) {
  const edges = edgesOf(points.map(point => metersFrom(points[0], point)));
  return edges.some((one, index) => edges.some((other, at) => {
    const neighbors = at === index + 1 || (index === 0 && at === edges.length - 1);
    return at > index && !neighbors && !!crossing(...one, ...other);
  }));
}

/**
 * Prepares the boundary, or returns null if it does not allow navigation. Only lines between "allowed" and "not
 * allowed" are kept: the wall between two adjoining areas is no boundary, the edge of a cut-out is one.
 */
export function presenceArea(boundary: VenueBoundary | null): PresenceArea | null {
  if (!boundary?.confirmed || [...boundary.areas, ...boundary.excluded].some(({ points }) => crossesItself(points))) return null;
  const origin = boundary.areas[0].points[0];
  const rings = (items: VenueBoundary["areas"]) => items.map(({ points }) => points.map(point => metersFrom(origin, point)));
  const [areas, excluded] = [rings(boundary.areas), rings(boundary.excluded)];
  const all = [...areas, ...excluded].flatMap(edgesOf);
  const edges = all.flatMap(([a, b]): Edge[] => {
    const length = gap(a, b);
    if (length < SIDE_METERS) return [];
    const cuts = [a, b];
    for (const [c, d] of all) {
      const hit = crossing(a, b, c, d);
      if (hit) cuts.push(hit);
      // Lines on top of each other never cross, so their ends split them.
      for (const end of [c, d]) {
        const near = closestOnSegment(end, a, b);
        if (gap(end, near) < SIDE_METERS) cuts.push(near);
      }
    }
    cuts.sort((p, q) => gap(a, p) - gap(a, q));
    const side: Local = [(a[1] - b[1]) / length * SIDE_METERS * 2, (b[0] - a[0]) / length * SIDE_METERS * 2];
    return cuts.slice(1).flatMap((end, index): Edge[] => {
      const start = cuts[index];
      const [x, y] = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
      const separates = isAllowed(areas, excluded, [x + side[0], y + side[1]]) !== isAllowed(areas, excluded, [x - side[0], y - side[1]]);
      return gap(start, end) > SIDE_METERS && separates ? [[start, end]] : [];
    });
  });
  return edges.length ? { origin, areas, excluded, edges } : null;
}

/** Decides only if the whole circle of `accuracy` meters lies on one side of the boundary. */
export function presenceOf(area: PresenceArea, { lat, lng, accuracy }: DeviceFix): Presence {
  const usable = [lat, lng, accuracy].every(Number.isFinite) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && accuracy >= 0;
  if (!usable) return "invalid";
  const at = metersFrom(area.origin, { lat, lng });
  const toEdge = Math.min(...area.edges.map(([a, b]) => gap(at, closestOnSegment(at, a, b))));
  if (toEdge <= accuracy) return "unclear";
  return isAllowed(area.areas, area.excluded, at) ? "inside" : "outside";
}

/** Routes need a confirmed boundary and drawn walkways. An address is not enough. */
export const hasNavigation = (map: VenueMap) => map.paths.length > 0 && !!presenceArea(map.boundary);
