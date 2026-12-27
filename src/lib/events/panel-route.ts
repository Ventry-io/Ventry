import type { VenueMap } from "@/types/schemas/event/venue-map";
import { doorProblems, entrancesOf, findDoorRoute, type IndoorRoute, type Maneuver } from "./indoor";
import { crossesItself } from "./presence";

/** A session of the current event. `locationId` is null if it has no room yet. */
export type Panel = { key: string; title: string; locationId: string | null };

export type PanelRoute =
  | { kind: "route"; route: IndoorRoute }
  /** The key is not in the program of this event. */
  | { kind: "unknown-panel" }
  | { kind: "same-room" }
  | { kind: "no-room"; panel: string }
  | { kind: "no-entrance"; room: string }
  | { kind: "no-way" };

/** The way between the rooms that the program assigns to two sessions right now. Never guesses. */
export function findPanelRoute(map: VenueMap, panels: Panel[], fromKey: string, toKey: string, stepFree = false): PanelRoute {
  const [from, to] = [fromKey, toKey].map(key => panels.find(panel => panel.key === key));
  if (!from || !to) return { kind: "unknown-panel" };
  const [start, end] = [from, to].map(panel => map.locations.find(({ id }) => id === panel.locationId));
  if (!start) return { kind: "no-room", panel: from.title };
  if (!end) return { kind: "no-room", panel: to.title };
  const [a, b] = [entrancesOf(map, start), entrancesOf(map, end)];
  if (start.id === end.id || a.rooms.some(room => b.rooms.includes(room))) return { kind: "same-room" };
  if (!a.doors.length) return { kind: "no-entrance", room: start.name };
  if (!b.doors.length) return { kind: "no-entrance", room: end.name };
  const route = findDoorRoute(map, start, end, stepFree);
  return route ? { kind: "route", route } : { kind: "no-way" };
}

/** What the visitor reads instead of a route. */
export function panelRouteMessage(result: Exclude<PanelRoute, { kind: "route" }>) {
  switch (result.kind) {
    case "unknown-panel": return "Dieses Panel gehört nicht zum Programm dieser Veranstaltung.";
    case "same-room": return "Beide Panels sind im selben Raum.";
    case "no-room": return `Für „${result.panel}“ ist kein Raum im Gebäudeplan eingetragen.`;
    case "no-entrance": return `Für den Raum „${result.room}“ ist noch kein Eingang eingetragen.`;
    case "no-way": return "Kein begehbarer Weg zwischen diesen Räumen gefunden.";
  }
}

/** Directions in the language of the panel navigation. `next` is the maneuver after a floor change. */
export function panelInstruction(map: VenueMap, { direction, connector }: Maneuver, next: Maneuver | undefined, room: string) {
  if (connector) {
    const floor = map.floors.find(({ id }) => id === next?.floorId)?.name ?? "";
    return `${connector === "elevator" ? "Mit dem Aufzug" : "Über die Treppe"} ${direction === "down" ? "nach unten" : "nach oben"}: ${floor}`;
  }
  if (direction === "left") return "Links abbiegen";
  if (direction === "right") return "Rechts abbiegen";
  return direction === "uturn" ? "Umdrehen" : `Ziel erreicht: ${room}`;
}

/** What the organizer still has to add before visitors get routes. Saving is possible without it. */
export function navigationProblems(map: VenueMap): string[] {
  const names = (places: { name: string }[]) => places.map(({ name }) => name || "Unnamed location").join(", ");
  const { withoutDoor, withoutWalkway, cutOff } = doorProblems(map);
  const areas = [...(map.boundary?.areas ?? []), ...(map.boundary?.excluded ?? [])];
  return [
    !map.boundary && "The venue boundary is missing. Draw it in the Outside tab.",
    areas.some(({ points }) => crossesItself(points)) && "A boundary line crosses itself. Move its corners in the Outside tab.",
    map.boundary && !map.boundary.confirmed && "The venue boundary is not confirmed yet. Check and confirm it in the Outside tab.",
    !map.locations.length && "The building plan has no locations.",
    !map.paths.length && "The building plan has no walkways.",
    withoutDoor.length > 0 && `No entrance: ${names(withoutDoor)}.`,
    map.paths.length > 0 && withoutWalkway.length > 0 && `No walkway within 3 m of an entrance: ${names(withoutWalkway)}.`,
    cutOff.length > 0 && `Not connected with the other rooms: ${names(cutOff)}.`,
  ].filter(item => typeof item === "string");
}
