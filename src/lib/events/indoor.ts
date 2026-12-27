import type { IndoorLocation, VenueConnector, VenueFloor, VenueMap, VenueRoom } from "@/types/schemas/event/venue-map";
import type { Point, Position } from "./navigation";

export type Spot = { floorId: string; x: number; y: number };
/** Meters east and north of the center of the floor plan. */
export type Local = [number, number];

export type Maneuver = {
  instruction: string;
  direction: "left" | "right" | "uturn" | "up" | "down" | "arrive";
  floorId: string;
  /** The way from the previous maneuver to this one. */
  points: Local[];
  meters: number;
  /** Extra time for stairs and elevators. */
  seconds: number;
  connector?: VenueConnector["kind"];
};
export type IndoorRoute = { maneuvers: Maneuver[] };

const METERS_PER_DEGREE = 40_075_017 / 360;
/** Slower than outdoors: doors, corners and crowds. */
const WALKING_SPEED = 1.1;
/** Walkways that miss each other by less than this still count as connected. */
const JOIN_METERS = 1.5;
/** Makes a way through a room worse than a walkway around it that is not much longer. */
const ROOM_DETOUR_METERS = 20;
const TURN_DEGREES = 40;
const LANDMARK_METERS = 8;
const SHORT_METERS = 5;

/** An entrance, stairs or elevator this far from a walkway still counts as connected to it. */
export const DOOR_METERS = 3;
/** Where a door touches a wall. */
const WALL_METERS = 0.3;

const minus = (a: Local, b: Local): Local => [a[0] - b[0], a[1] - b[1]];
const distance = (a: Local, b: Local) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const bearingOf = (a: Local, b: Local) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI + 360) % 360;
const turnBetween = (a: Local, b: Local, c: Local) => (bearingOf(b, c) - bearingOf(a, b) + 540) % 360 - 180;
export const lengthOf = (points: Local[]) => points.reduce((sum, point, index) => index ? sum + distance(points[index - 1], point) : 0, 0);

export const toLocal = (floor: VenueFloor, { x, y }: { x: number; y: number }): Local =>
  [(x - 0.5) * floor.widthMeters, (0.5 - y) * floor.widthMeters * floor.aspect];

// The map library needs coordinates on a globe. A floor lies at 0°/0°, where one degree is equally long both ways.
export const localToPosition = ([east, north]: Local): Position => [east / METERS_PER_DEGREE, north / METERS_PER_DEGREE];
export const spotToPoint = (floor: VenueFloor, spot: { x: number; y: number }): Point => {
  const [lng, lat] = localToPosition(toLocal(floor, spot));
  return { lat, lng };
};
export function pointToSpot(floor: VenueFloor, { lat, lng }: Point) {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return {
    x: clamp(lng * METERS_PER_DEGREE / floor.widthMeters + 0.5),
    y: clamp(0.5 - lat * METERS_PER_DEGREE / (floor.widthMeters * floor.aspect)),
  };
}

type PlanSpot = { x: number; y: number };

/** Where a horizontal line crosses the outline of a room, from left to right. */
const crossings = (points: PlanSpot[], y: number) => points.flatMap((a, index) => {
  const b = points[(index + 1) % points.length];
  return (a.y > y) === (b.y > y) ? [] : [a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x)];
}).sort((a, b) => a - b);

/** Share of the floor plan that a room covers. */
export const roomArea = (points: PlanSpot[]) => Math.abs(points.reduce((sum, a, index) => {
  const b = points[(index + 1) % points.length];
  return sum + a.x * b.y - b.x * a.y;
}, 0)) / 2;

/** The spot in a room with the most space around it, for its name. Lies inside for L and U shapes too. */
export function roomCenter(points: PlanSpot[]): PlanSpot {
  const heights = points.map(({ y }) => y);
  const [top, bottom] = [Math.min(...heights), Math.max(...heights)];
  let best = { x: points[0].x, y: points[0].y, space: -1 };
  // The middle comes first, so it wins if other heights are equally good.
  for (const share of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
    const y = top + (bottom - top) * share;
    const line = crossings(points, y);
    for (let index = 0; index + 1 < line.length; index += 2) {
      const x = (line[index] + line[index + 1]) / 2;
      const space = Math.min(...points.map((point, i) => {
        const next = points[(i + 1) % points.length];
        const near = closestOnSegment([x, y], [point.x, point.y], [next.x, next.y]);
        return Math.hypot(near[0] - x, near[1] - y);
      }));
      if (space > best.space + 1e-9) best = { x, y, space };
    }
  }
  return { x: best.x, y: best.y };
}

export const isInside = (points: PlanSpot[], { x, y }: PlanSpot) => crossings(points, y).filter(at => at < x).length % 2 === 1;

/** The room at a spot. The smallest one if rooms lie inside each other. */
export function roomAt(rooms: VenueRoom[], floorId: string, spot: PlanSpot): VenueRoom | null {
  return rooms.filter(room => room.floorId === floorId && isInside(room.points, spot))
    .sort((a, b) => roomArea(a.points) - roomArea(b.points))[0] ?? null;
}

/** Width and depth in meters, for example "9 × 6.5 m". */
export function roomSize({ widthMeters, aspect }: Pick<VenueFloor, "widthMeters" | "aspect">, points: PlanSpot[]) {
  const span = (values: number[], meters: number) => Math.round((Math.max(...values) - Math.min(...values)) * meters * 10) / 10;
  return `${span(points.map(({ x }) => x), widthMeters)} × ${span(points.map(({ y }) => y), widthMeters * aspect)} m`;
}

/** Two corners make a rectangle, more make a free shape. */
export const roomShape = (corners: PlanSpot[]): PlanSpot[] => corners.length === 2
  ? [corners[0], { x: corners[1].x, y: corners[0].y }, corners[1], { x: corners[0].x, y: corners[1].y }]
  : corners;

/** Moves one corner. A rectangle stays a rectangle. */
export function moveCorner(points: PlanSpot[], index: number, to: PlanSpot): PlanSpot[] {
  const from = points[index];
  const rectangle = points.length === 4 && points.every((a, i) => {
    const [b, c] = [points[(i + 1) % 4], points[(i + 2) % 4]];
    return (a.x === b.x && b.y === c.y) || (a.y === b.y && b.x === c.x);
  });
  return points.map((point, i) => i === index ? to : !rectangle ? point
    : { x: point.x === from.x ? to.x : point.x, y: point.y === from.y ? to.y : point.y });
}

/** The spot on the outline of a room closest to `spot`, and how many meters lie between them. */
export function onOutline(floor: VenueFloor, points: { x: number; y: number }[], spot: { x: number; y: number }): { spot: { x: number; y: number }; meters: number } {
  const at = toLocal(floor, spot);
  const line = points.map(point => toLocal(floor, point));
  const near = line.map((corner, index) => closestOnSegment(at, corner, line[(index + 1) % line.length]));
  const meters = near.map(([x, y]) => Math.hypot(x - at[0], y - at[1]));
  const best = meters.indexOf(Math.min(...meters));
  const [lng, lat] = localToPosition(near[best]);
  return { spot: pointToSpot(floor, { lat, lng }), meters: meters[best] };
}

export function closestOnSegment(point: Local, a: Local, b: Local): Local {
  const [dx, dy] = minus(b, a);
  const squared = dx * dx + dy * dy;
  const t = squared ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / squared)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}

export function crossing(a: Local, b: Local, c: Local, d: Local): Local | null {
  const [r, s, q] = [minus(b, a), minus(d, c), minus(c, a)];
  const cross = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(cross) < 1e-9) return null;
  const t = (q[0] * s[1] - q[1] * s[0]) / cross;
  const u = (q[0] * r[1] - q[1] * r[0]) / cross;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
}

type Node = { floorId: string; at: Local; connector?: string };

/**
 * Real buildings need a few hundred links. Without a limit, a small map with crowded lines or overlapping rooms creates
 * millions and freezes the browser. What is left out shows up as "not connected" in the designer.
 */
const MAX_WORK = 20_000;

class Graph {
  private work = 0;
  /** Counts one generated link or wall check. False when the map has used up its share. */
  spend() {
    return ++this.work <= MAX_WORK;
  }
  nodes = new Map<string, Node>();
  edges = new Map<string, { to: string; cost: number }[]>();
  add(key: string, node: Node) {
    if (!this.nodes.has(key)) {
      this.nodes.set(key, node);
      this.edges.set(key, []);
    }
    return key;
  }
  link(a: string, b: string, cost: number) {
    if (a === b) return;
    this.edges.get(a)?.push({ to: b, cost });
    this.edges.get(b)?.push({ to: a, cost });
  }
  reachable(from: string) {
    const seen = new Set([from]);
    // A set also visits what is added while looping.
    for (const key of seen) for (const { to } of this.edges.get(key) ?? []) seen.add(to);
    return seen;
  }
  /** Dijkstra, from the best of several starts to the best of several ends. */
  shortest(from: string[], to: string[]): Node[] | null {
    const cost = new Map(from.map(key => [key, 0]));
    const previous = new Map<string, string>();
    const open = new Set(from);
    while (open.size) {
      let current = "";
      for (const key of open) if (!current || (cost.get(key) ?? 0) < (cost.get(current) ?? 0)) current = key;
      if (to.includes(current)) {
        const keys = [current];
        for (let before = previous.get(current); before !== undefined; before = previous.get(before)) keys.unshift(before);
        return keys.map(key => this.nodes.get(key) as Node);
      }
      open.delete(current);
      for (const edge of this.edges.get(current) ?? []) {
        const next = (cost.get(current) ?? 0) + edge.cost;
        if (next >= (cost.get(edge.to) ?? Number.POSITIVE_INFINITY)) continue;
        cost.set(edge.to, next);
        previous.set(edge.to, current);
        open.add(edge.to);
      }
    }
    return null;
  }
}

/** `room` is the one around an anchor that is not a door, so its own walls do not count. */
type Anchor = { key: string; spot: PlanSpot; at: Local; room?: string };

/** `strict` uses only what the organizer has drawn: no straight lines, no long jumps to a walkway, no ways through rooms. */
function addFloor(graph: Graph, map: VenueMap, floor: VenueFloor, anchors: Anchor[], strict: boolean) {
  const node = (at: Local) => graph.add(`${floor.id}:${at[0].toFixed(2)}:${at[1].toFixed(2)}`, { floorId: floor.id, at });
  const segments = map.paths.filter(path => path.floorId === floor.id).flatMap(path => {
    const points = path.points.map(point => toLocal(floor, point));
    return points.slice(1).map((b, index) => ({ a: points[index], b, cuts: [points[index], b] }));
  });
  // Without walkways only the direction is known.
  if (!segments.length) {
    if (strict) return;
    anchors.forEach((a, index) => {
      for (const b of anchors.slice(index + 1)) graph.link(a.key, b.key, distance(a.at, b.at));
    });
    return;
  }
  segments.forEach((one, index) => {
    for (const other of segments.slice(index + 1)) {
      const point = crossing(one.a, one.b, other.a, other.b);
      if (point) {
        if (!graph.spend()) return;
        one.cuts.push(point);
        other.cuts.push(point);
        continue;
      }
      for (const [segment, ends] of [[one, [other.a, other.b]], [other, [one.a, one.b]]] as const) {
        for (const end of ends) {
          const near = closestOnSegment(end, segment.a, segment.b);
          const gap = distance(end, near);
          if (gap > JOIN_METERS) continue;
          if (!graph.spend()) return;
          segment.cuts.push(near);
          graph.link(node(end), node(near), gap);
        }
      }
    }
  });
  const walls = strict ? map.rooms.filter(room => room.floorId === floor.id).map(room => ({ id: room.id, outline: room.points.map(point => toLocal(floor, point)) })) : [];
  const throughWall = (anchor: Anchor, to: Local) => walls.some(({ id, outline }) => id !== anchor.room && outline.some((a, index) => {
    const hit = crossing(anchor.at, to, a, outline[(index + 1) % outline.length]);
    return hit && distance(hit, anchor.at) > WALL_METERS && distance(hit, to) > WALL_METERS;
  }));
  for (const anchor of anchors) {
    let best = { segment: segments[0], near: segments[0].a, gap: Number.POSITIVE_INFINITY };
    for (const segment of segments) {
      const near = closestOnSegment(anchor.at, segment.a, segment.b);
      const gap = distance(anchor.at, near);
      if (gap < best.gap && !(strict && (gap > DOOR_METERS || !graph.spend() || throughWall(anchor, near)))) best = { segment, near, gap };
    }
    if (best.gap === Number.POSITIVE_INFINITY) continue;
    best.segment.cuts.push(best.near);
    graph.link(anchor.key, node(best.near), best.gap);
  }
  // Walkways that end in the same room or at its walls connect through it, if visitors can go there.
  const ends = map.paths.filter(path => path.floorId === floor.id).flatMap(({ points }) => [points[0], points[points.length - 1]]);
  for (const room of strict ? [] : map.rooms) {
    if (room.floorId !== floor.id || !room.locationId) continue;
    const outline = room.points.map(point => toLocal(floor, point));
    const contains = (spot: PlanSpot) => {
      const at = toLocal(floor, spot);
      return isInside(room.points, spot)
        || outline.some((a, index) => distance(at, closestOnSegment(at, a, outline[(index + 1) % outline.length])) <= JOIN_METERS);
    };
    const doors = ends.filter(contains).map(end => toLocal(floor, end));
    doors.forEach((door, index) => {
      for (const other of doors.slice(index + 1)) {
        if (!graph.spend()) return;
        graph.link(node(door), node(other), distance(door, other) + ROOM_DETOUR_METERS);
      }
      for (const { key, spot, at } of anchors) {
        if (!isInside(room.points, spot)) continue;
        if (!graph.spend()) return;
        graph.link(key, node(door), distance(at, door));
      }
    });
  }
  for (const { a, cuts } of segments) {
    cuts.sort((p, q) => distance(a, p) - distance(a, q));
    for (let index = 1; index < cuts.length; index++) graph.link(node(cuts[index - 1]), node(cuts[index]), distance(cuts[index - 1], cuts[index]));
  }
}

/** Douglas-Peucker: drops points that are only drawing noise, which would otherwise count as turns. */
function simplify(points: Local[]): Local[] {
  if (points.length < 3) return points;
  const [first, last] = [points[0], points[points.length - 1]];
  let far = { index: 0, gap: 0 };
  for (let index = 1; index < points.length - 1; index++) {
    const gap = distance(points[index], closestOnSegment(points[index], first, last));
    if (gap > far.gap) far = { index, gap };
  }
  return far.gap < 0.75 ? [first, last] : [...simplify(points.slice(0, far.index + 1)).slice(0, -1), ...simplify(points.slice(far.index))];
}

function buildGraph(map: VenueMap, connectors: VenueConnector[], places: { key: string; spot: Spot }[], strict = false) {
  const level = new Map(map.floors.map((floor, index) => [floor.id, index]));
  const graph = new Graph();
  for (const floor of map.floors) {
    const anchors = [
      ...places.filter(({ spot }) => spot.floorId === floor.id).map(({ key, spot }) => ({ key, spot, at: toLocal(floor, spot) })),
      ...connectors.flatMap(({ id, stops }) => stops.filter(stop => stop.floorId === floor.id).map(stop => ({ key: `${id}/${floor.id}`, spot: stop, at: toLocal(floor, stop), connector: id, room: roomAt(map.rooms, floor.id, stop)?.id }))),
    ];
    for (const { key, spot: _, room: _room, ...anchor } of anchors as (Anchor & { connector?: string })[]) graph.add(key, { floorId: floor.id, ...anchor });
    addFloor(graph, map, floor, anchors, strict);
  }
  for (const { id, kind, stops } of connectors) {
    stops.forEach((a, index) => {
      for (const b of stops.slice(index + 1)) {
        const levels = Math.abs((level.get(a.floorId) ?? 0) - (level.get(b.floorId) ?? 0));
        // In meters of walking. The fixed part makes one ride cheaper than two shorter ones.
        graph.link(`${id}/${a.floorId}`, `${id}/${b.floorId}`, kind === "stairs" ? 5 + 20 * levels : 40 + 5 * levels);
      }
    });
  }
  return graph;
}

/** Locations that no walkway connects with the largest connected part of the building. */
export function unreachableLocations(map: VenueMap) {
  const graph = buildGraph(map, map.connectors, map.locations.map(spot => ({ key: `at ${spot.id}`, spot })));
  const seen = new Set<string>();
  const groups = map.locations.flatMap(({ id }) => {
    const start = `at ${id}`;
    if (seen.has(start)) return [];
    const group = graph.reachable(start);
    for (const key of group) seen.add(key);
    return [group];
  });
  const size = (group: Set<string>) => map.locations.filter(({ id }) => group.has(`at ${id}`)).length;
  const main = groups.sort((a, b) => size(b) - size(a))[0];
  return map.locations.filter(({ id }) => !main.has(`at ${id}`));
}

/** The default names read better with an article: "Take the stairs". */
export const connectorPhrase = (name: string) => name === "Stairs" || name === "Elevator" ? `the ${name.toLowerCase()}` : name;

/** The visitor confirms every maneuver, so two within a few steps become one: "Turn right, then take the stairs up". */
function joinShort(maneuvers: Maneuver[]) {
  const joined: Maneuver[] = [];
  for (let index = maneuvers.length - 1; index >= 0; index--) {
    const [turn, next] = [maneuvers[index - 1], maneuvers[index]];
    if (!turn || turn.connector || next.meters >= SHORT_METERS) {
      joined.unshift(next);
      continue;
    }
    joined.unshift({
      ...next, points: [...turn.points, ...next.points.slice(1)], meters: turn.meters + next.meters,
      instruction: `${turn.instruction}, then ${next.instruction.replace(/^T(?=urn |ake )/, "t")}`,
    });
    index--;
  }
  return joined;
}

/** Shortest way through the building, computed in the browser. Null when no walkway connects the two. */
export function findIndoorRoute(map: VenueMap, from: Spot, to: Spot & { id: string; name: string }, stepFree = false): IndoorRoute | null {
  const connectors = usableConnectors(map, stepFree);
  const graph = buildGraph(map, connectors, [{ key: "from", spot: from }, { key: "to", spot: to }]);
  if (!graph.nodes.has("from") || !graph.nodes.has("to")) return null;
  const nodes = graph.shortest(["from"], ["to"]);
  return nodes && { maneuvers: joinShort(maneuversOf(map, nodes, to)) };
}

const usableConnectors = (map: VenueMap, stepFree: boolean) => map.connectors.filter(({ kind }) => !stepFree || kind === "elevator");

function maneuversOf(map: VenueMap, nodes: Node[], to: { id: string; name: string }) {
  const level = new Map(map.floors.map((floor, index) => [floor.id, index]));
  const levelOf = (floorId: string) => level.get(floorId) ?? 0;
  const maneuvers: Maneuver[] = [];
  let leg: Node[] = [];
  /** Without a floor change, the leg ends at the destination. */
  const closeLeg = (change?: Pick<Maneuver, "instruction" | "direction" | "connector" | "seconds">) => {
    const { floorId } = leg[0];
    const floor = map.floors[levelOf(floorId)];
    const line = simplify(leg.map(node => node.at).filter((at, index, all) => !index || distance(at, all[index - 1]) > 0.05));
    let points = [line[0]];
    let side = "here";
    for (let index = 1; index < line.length - 1; index++) {
      points.push(line[index]);
      const turn = turnBetween(line[index - 1], line[index], line[index + 1]);
      if (Math.abs(turn) < TURN_DEGREES) continue;
      const direction = Math.abs(turn) > 150 ? "uturn" : turn < 0 ? "left" : "right";
      // The last steps off the walkway to a door are no turn of their own.
      if (!change && index === line.length - 2 && direction !== "uturn" && distance(line[index], line[index + 1]) < LANDMARK_METERS) {
        side = `on your ${direction}`;
        continue;
      }
      const landmark = map.locations.filter(item => item.floorId === floorId && item.id !== to.id)
        .map(item => ({ name: item.name, gap: distance(toLocal(floor, item), line[index]) }))
        .filter(item => item.gap < LANDMARK_METERS).sort((a, b) => a.gap - b.gap)[0];
      maneuvers.push({
        direction, floorId, points, meters: lengthOf(points), seconds: 0,
        instruction: `${direction === "uturn" ? "Turn around" : `Turn ${direction}`}${landmark ? ` at ${landmark.name}` : ""}`,
      });
      points = [line[index]];
    }
    points.push(line[line.length - 1]);
    maneuvers.push({ ...(change ?? { direction: "arrive", instruction: `${to.name} is ${side}`, seconds: 0 }), floorId, points, meters: lengthOf(points) });
  };
  for (const [index, node] of nodes.entries()) {
    leg.push(node);
    const next = nodes[index + 1];
    if (!next) {
      closeLeg();
      break;
    }
    if (next.floorId === node.floorId) continue;
    const connector = map.connectors.find(({ id }) => id === node.connector);
    const levels = levelOf(next.floorId) - levelOf(node.floorId);
    closeLeg({
      direction: levels > 0 ? "up" : "down",
      instruction: `Take ${connectorPhrase(connector?.name ?? "")} ${levels > 0 ? "up" : "down"} to ${map.floors[levelOf(next.floorId)].name}`,
      connector: connector?.kind,
      seconds: connector?.kind === "elevator" ? 45 : 20 * Math.abs(levels),
    });
    leg = [];
  }
  return maneuvers;
}

/** Where a place can be entered: the doors of its rooms. A place in the open, for example an info desk, is its own entrance. */
export function entrancesOf(map: VenueMap, place: IndoorLocation): { rooms: VenueRoom[]; doors: Spot[] } {
  const linked = map.rooms.filter(room => room.locationId === place.id);
  const around = linked.length ? null : roomAt(map.rooms, place.floorId, place);
  const rooms = around ? [around] : linked;
  return {
    rooms,
    doors: rooms.length ? rooms.flatMap(room => room.doors.map(door => ({ floorId: room.floorId, ...door })))
      : [{ floorId: place.floorId, x: place.x, y: place.y }],
  };
}

const doorKeys = (map: VenueMap, place: IndoorLocation) => entrancesOf(map, place).doors.map((_, index) => `door ${place.id} ${index}`);

/** Built once for every published map. A new map is a new object, so its network is never mixed with an old one. */
const networks = new WeakMap<VenueMap, Map<boolean, Graph>>();

/** Only the ways that the organizer has drawn, between the entrances of all places. */
function doorNetwork(map: VenueMap, stepFree: boolean) {
  const built = networks.get(map) ?? new Map<boolean, Graph>();
  networks.set(map, built);
  const known = built.get(stepFree);
  if (known) return known;
  const doors = map.locations.flatMap(place => entrancesOf(map, place).doors.map((spot, index) => ({ key: `door ${place.id} ${index}`, spot })));
  const graph = buildGraph(map, usableConnectors(map, stepFree), doors, true);
  built.set(stepFree, graph);
  return graph;
}

/** Shortest way from any door of one place to any door of another. Null when the drawn ways do not connect them. */
export function findDoorRoute(map: VenueMap, from: IndoorLocation, to: IndoorLocation, stepFree = false): IndoorRoute | null {
  const nodes = doorNetwork(map, stepFree).shortest(doorKeys(map, from), doorKeys(map, to));
  return nodes && { maneuvers: maneuversOf(map, nodes, to) };
}

/** Places that routes cannot use yet, by reason. */
export function doorProblems(map: VenueMap) {
  const graph = doorNetwork(map, false);
  const withoutDoor = map.locations.filter(place => !doorKeys(map, place).length);
  const isJoined = (key: string) => !!graph.edges.get(key)?.length;
  const withoutWalkway = map.locations.filter(place => !withoutDoor.includes(place) && !doorKeys(map, place).some(isJoined));
  const joined = map.locations.filter(place => !withoutDoor.includes(place) && !withoutWalkway.includes(place));
  const groups = joined.map(place => {
    const reached = new Set(doorKeys(map, place).flatMap(key => [...graph.reachable(key)]));
    return joined.filter(other => doorKeys(map, other).some(key => reached.has(key)));
  });
  const main = groups.sort((a, b) => b.length - a.length)[0] ?? [];
  return { withoutDoor, withoutWalkway, cutOff: joined.filter(place => !main.includes(place)) };
}

/** Where someone is who has done `done` maneuvers and walked `walked` meters toward the next one. */
export function indoorPosition(route: IndoorRoute, done: number, walked: number): { floorId: string; at: Local; bearing: number | null } {
  const { points, floorId } = route.maneuvers[Math.min(done, route.maneuvers.length - 1)];
  let left = done >= route.maneuvers.length ? Number.POSITIVE_INFINITY : walked;
  let bearing: number | null = null;
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1], points[index]];
    const length = distance(a, b);
    if (!length) continue;
    bearing = bearingOf(a, b);
    if (left < length) return { floorId, at: [a[0] + (b[0] - a[0]) * left / length, a[1] + (b[1] - a[1]) * left / length], bearing };
    left -= length;
  }
  return { floorId, at: points[points.length - 1], bearing };
}

/** The part of the route still ahead on one floor. */
export function indoorLines(route: IndoorRoute, done: number, walked: number, floorId: string): Local[][] {
  return route.maneuvers.slice(done).flatMap((maneuver, index) => {
    if (maneuver.floorId !== floorId) return [];
    if (index || !walked) return [maneuver.points];
    const { at } = indoorPosition(route, done, walked);
    let passed = 0;
    const ahead = maneuver.points.filter((point, i, all) => {
      if (i) passed += distance(all[i - 1], point);
      return passed > walked;
    });
    return [[at, ...ahead]];
  });
}

export function indoorRemaining(route: IndoorRoute, done: number, walked: number) {
  const ahead = route.maneuvers.slice(done);
  const meters = Math.max(0, ahead.reduce((sum, maneuver) => sum + maneuver.meters, 0) - walked);
  return { meters, seconds: meters / WALKING_SPEED + ahead.reduce((sum, maneuver) => sum + maneuver.seconds, 0) };
}

/** Average length of a walking step. */
export const STRIDE_METERS = 0.7;

/** Learns the length of a visitor's steps from a finished part of the route. Someone may confirm a turn late, so one part only counts half. */
export function calibrateStride(stride: number, meters: number, steps: number) {
  // Short parts say little, and a phone lying still or a skipped part gives far too few steps.
  if (meters < 8 || !steps) return stride;
  const measured = meters / steps;
  return measured < 0.4 || measured > 1.1 ? stride : (stride + measured) / 2;
}

/** Counts steps from the length of the acceleration vector (gravity included): every step is one short peak. */
export function createStepCounter() {
  let average = 9.81;
  let armed = true;
  let last = Number.NEGATIVE_INFINITY;
  return (acceleration: number, time: number) => {
    average += (acceleration - average) * 0.05;
    const peak = acceleration - average;
    if (peak < 0.3) armed = true;
    if (!armed || peak < 1.2 || time - last < 300) return false;
    armed = false;
    last = time;
    return true;
  };
}
