import { z } from "zod";
import { distanceMeters, formatDistance } from "./distance";

export type Point = { lat: number; lng: number };
/** GeoJSON order: longitude, latitude. */
export type Position = [number, number];

export type RouteStep = { instruction: string; direction: "straight" | "left" | "right" | "uturn" | "arrive"; at: number };
export type WalkingRoute = {
  line: Position[];
  /** Meters from the start for every point of `line`. */
  along: number[];
  steps: RouteStep[];
  /** Meters at both ends that are not on a mapped path, only a straight connection. */
  startGap: number;
  endGap: number;
  duration: number;
};

// FOSSGIS runs this server: at most one request per second, visible attribution, no heavy use.
// https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/
const ROUTING_URL = "https://routing.openstreetmap.de/routed-foot/route/v1/foot";
const WALKING_SPEED = 1.25;
/** Below this, a path network adds nothing: point straight at the destination. */
const DIRECT_METERS = 30;

const responseSchema = z.object({
  routes: z.array(z.object({
    legs: z.array(z.object({
      steps: z.array(z.object({
        name: z.string(),
        duration: z.number(),
        geometry: z.object({ coordinates: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(1) }),
        maneuver: z.object({ type: z.string(), modifier: z.string().optional(), exit: z.number().optional() }),
      })).min(1),
    })).min(1),
  })).min(1),
});
type RoutingResponse = z.infer<typeof responseSchema>;
type RawStep = RoutingResponse["routes"][number]["legs"][number]["steps"][number];

const toPoint = ([lng, lat]: Position): Point => ({ lat, lng });
const toPosition = ({ lat, lng }: Point): Position => [lng, lat];

const distancesAlong = (line: Position[]) => {
  let total = 0;
  return line.map((position, index) => {
    if (index) total += distanceMeters(toPoint(line[index - 1]), toPoint(position));
    return total;
  });
};

export const routeLength = (route: WalkingRoute) => route.along[route.along.length - 1];

/** A straight line, for short distances and wherever no mapped path is known. */
export function directRoute(from: Point, to: Point): WalkingRoute {
  const line = [toPosition(from), toPosition(to)];
  const along = distancesAlong(line);
  return { line, along, steps: [], startGap: along[1], endGap: 0, duration: along[1] / WALKING_SPEED };
}

function describeStep({ maneuver: { type, modifier = "", exit }, name }: RawStep): Omit<RouteStep, "at"> | null {
  const direction = modifier === "uturn" ? "uturn" : modifier.includes("left") ? "left" : modifier.includes("right") ? "right" : "straight";
  const onto = name ? ` onto ${name}` : "";
  if (type === "depart") return { direction: "straight", instruction: name ? `Start on ${name}` : "Follow the blue line" };
  if (type === "arrive") return { direction: "arrive", instruction: "Walk to your destination" };
  if (type.startsWith("exit ")) return null;
  if (type === "roundabout" || type === "rotary") return { direction, instruction: exit ? `Take exit ${exit} at the roundabout${onto}` : `Cross the roundabout${onto}` };
  if (direction === "uturn") return { direction, instruction: `Turn around${onto}` };
  if (direction === "straight") {
    // A renamed street needs no action.
    return type === "new name" || type === "notification" ? null : { direction, instruction: `Continue straight${onto}` };
  }
  if (modifier.startsWith("slight")) return { direction, instruction: `Keep ${direction}${onto}` };
  return { direction, instruction: `Turn ${modifier.startsWith("sharp") ? "sharp " : ""}${direction}${onto}` };
}

export function parseRoute(data: unknown, from: Point, to: Point): WalkingRoute {
  const rawSteps = responseSchema.parse(data).routes[0].legs.flatMap(leg => leg.steps);
  // Start and destination belong to the line, so progress also covers the stretches off the path network.
  const line: Position[] = [toPosition(from)];
  const starts = rawSteps.map(step => {
    const [first] = step.geometry.coordinates;
    const last = line[line.length - 1];
    const start = last[0] === first[0] && last[1] === first[1] ? line.length - 1 : line.length;
    for (const position of step.geometry.coordinates) {
      const previous = line[line.length - 1];
      if (previous[0] !== position[0] || previous[1] !== position[1]) line.push(position);
    }
    return Math.min(start, line.length - 1);
  });
  const pathEnd = line.length - 1;
  line.push(toPosition(to));
  const along = distancesAlong(line);
  const startGap = along[starts[0]];
  const endGap = along[line.length - 1] - along[pathEnd];
  // Both ends snapped to a street further away than the destination itself, for example inside one hall.
  if (startGap + endGap >= distanceMeters(from, to)) return directRoute(from, to);
  const steps = rawSteps.flatMap((step, index) => {
    const described = describeStep(step);
    return described ? [{ ...described, at: along[starts[index]] }] : [];
  });
  return { line, along, steps, startGap, endGap, duration: rawSteps.reduce((sum, step) => sum + step.duration, (startGap + endGap) / WALKING_SPEED) };
}

export async function fetchWalkingRoute(from: Point, to: Point, signal: AbortSignal): Promise<WalkingRoute> {
  if (distanceMeters(from, to) < DIRECT_METERS) return directRoute(from, to);
  // Six decimals are 10 cm; more digits would only reveal GPS noise.
  const coordinates = [from, to].map(({ lat, lng }) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(";");
  const response = await fetch(`${ROUTING_URL}/${coordinates}?overview=false&geometries=geojson&steps=true`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) throw new Error(`Routing failed (${response.status})`);
  return parseRoute(await response.json(), from, to);
}

const METERS_PER_DEGREE = 40_075_017 / 360;

/** Closest spot on the route: how far along it is and how far the visitor is away from it. */
export function progressOn(route: WalkingRoute, position: Point) {
  const scale = Math.cos(position.lat * Math.PI / 180);
  const local = route.line.map(([lng, lat]) => [(lng - position.lng) * scale * METERS_PER_DEGREE, (lat - position.lat) * METERS_PER_DEGREE]);
  let best = { along: 0, offRoute: Number.POSITIVE_INFINITY, snapped: position, bearing: 0 };
  for (let index = 1; index < local.length; index++) {
    const [ax, ay] = local[index - 1];
    const [dx, dy] = [local[index][0] - ax, local[index][1] - ay];
    const squared = dx * dx + dy * dy;
    if (!squared) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / squared));
    const offRoute = Math.hypot(ax + t * dx, ay + t * dy);
    if (offRoute >= best.offRoute) continue;
    const [a, b] = [route.line[index - 1], route.line[index]];
    best = {
      along: route.along[index - 1] + t * (route.along[index] - route.along[index - 1]),
      offRoute,
      snapped: { lng: a[0] + t * (b[0] - a[0]), lat: a[1] + t * (b[1] - a[1]) },
      bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360,
    };
  }
  return best;
}

export const nextStep = (route: WalkingRoute, along: number) => route.steps.find(step => step.at > along + 4) ?? null;

export function remaining(route: WalkingRoute, along: number) {
  const length = routeLength(route);
  const meters = Math.max(0, length - along);
  return { meters, seconds: length ? route.duration * meters / length : 0 };
}

function slice(route: WalkingRoute, from: number, to: number): Position[] {
  if (to <= from) return [];
  const at = (meters: number): Position => {
    const index = Math.max(1, route.along.findIndex(value => value >= meters));
    const [a, b] = [route.line[index - 1], route.line[index]];
    const span = route.along[index] - route.along[index - 1];
    const t = span ? (meters - route.along[index - 1]) / span : 0;
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  };
  return [at(from), ...route.line.filter((_, index) => route.along[index] > from && route.along[index] < to), at(to)];
}

/** What is still ahead: a solid line on mapped paths, dashed lines where only the direction is known. */
export function routeAhead(route: WalkingRoute, along: number) {
  const length = routeLength(route);
  const pathEnd = length - route.endGap;
  return {
    solid: slice(route, Math.max(along, route.startGap), pathEnd),
    dashed: [slice(route, along, Math.min(route.startGap, length)), slice(route, Math.max(along, pathEnd), length)].filter(line => line.length > 1),
  };
}

export function formatDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** GPS cannot do better than a few meters, so guidance is rounded to 10 m. */
export const formatGuidance = (meters: number) => meters < 1000 ? `${Math.max(10, Math.round(meters / 10) * 10)} m` : formatDistance(meters);

/**
 * Compass direction the phone points to, clockwise from north, from `deviceorientationabsolute` angles.
 * Adds the direction of the screen's top edge and of the back camera, so it works flat in the hand and held upright.
 */
export function compassHeading(alpha: number, beta: number, gamma: number, screenAngle: number) {
  const rad = Math.PI / 180;
  const [sa, ca, sb, cb, sg, cg] = [alpha, beta, gamma].flatMap(angle => [Math.sin(angle * rad), Math.cos(angle * rad)]);
  const [ss, cs] = [Math.sin(screenAngle * rad), Math.cos(screenAngle * rad)];
  const top = [cs * -cb * sa + ss * (ca * cg - sa * sb * sg), cs * cb * ca + ss * (sa * cg + ca * sb * sg)];
  const back = [-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg];
  return (Math.atan2(top[0] + back[0], top[1] + back[1]) * 180 / Math.PI + 360) % 360;
}
