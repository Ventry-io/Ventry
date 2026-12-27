import { describe, expect, it } from "vitest";
import { emptyVenueMap, VenueMapSchema, type VenueMap } from "@/types/schemas/event/venue-map";
import { findPanelRoute, navigationProblems, panelRouteMessage } from "./panel-route";

// 100 x 60 m per floor. Rooms lie north of a corridor along the middle.
const floor = (id: string, name: string) => ({ id, name, url: null, widthMeters: 100, aspect: 0.6 });
const place = (id: string, floorId: string, x: number) => ({ id, name: `Room ${id}`, description: "", floorId, x, y: 0.3 });
type Spot = { x: number; y: number };
const room = (id: string, floorId: string, x: number, doors: Spot[] = [{ x, y: 0.46 }]) => ({
  id: `room-${id}`, floorId, name: "", locationId: id as string | null, doors,
  points: [{ x: x - 0.1, y: 0.1 }, { x: x + 0.1, y: 0.1 }, { x: x + 0.1, y: 0.46 }, { x: x - 0.1, y: 0.46 }],
});
const path = (id: string, floorId: string, from: number, to: number) => ({ id, floorId, points: [{ x: from, y: 0.5 }, { x: to, y: 0.5 }] });
const stop = (floorId: string, x = 0.5) => ({ floorId, x, y: 0.5 });
const venue: VenueMap = {
  ...emptyVenueMap(),
  floors: [floor("g", "Ground floor"), floor("u", "Floor 1")],
  locations: [place("A", "g", 0.2), place("B", "g", 0.8), place("C", "u", 0.8)],
  rooms: [room("A", "g", 0.2), room("B", "g", 0.8), room("C", "u", 0.8)],
  paths: [path("wg", "g", 0.1, 0.9), path("wu", "u", 0.1, 0.9)],
  connectors: [{ id: "s", kind: "stairs", name: "Stairs", stops: [stop("g"), stop("u")] }],
};
const panels = [["a", "A"], ["a2", "A"], ["b", "B"], ["c", "C"], ["none", null], ["old", "deleted"]].map(([key, locationId]) => ({ key: key as string, title: `Panel ${key}`, locationId }));
const find = (map: VenueMap, from: string, to: string, stepFree = false) => findPanelRoute(map, panels, from, to, stepFree);
const meters = (result: ReturnType<typeof find>) => result.kind === "route" ? result.route.maneuvers.reduce((sum, item) => sum + item.meters, 0) : result.kind;

describe("routes between sessions", () => {
  it("uses a map that can be saved", () => expect(VenueMapSchema.safeParse(venue).success).toBe(true));

  it("leads from door to door along the corridor", () => {
    // 2.4 m to the corridor, 60 m along it, 2.4 m to the door.
    expect(meters(find(venue, "a", "b"))).toBeCloseTo(64.8, 1);
  });

  it("takes the cheapest pair of entrances", () => {
    const rooms = [room("A", "g", 0.2, [{ x: 0.12, y: 0.46 }, { x: 0.28, y: 0.46 }]), room("B", "g", 0.8, [{ x: 0.88, y: 0.46 }, { x: 0.72, y: 0.46 }])];
    expect(meters(find({ ...venue, rooms }, "a", "b"))).toBeCloseTo(48.8, 1);
  });

  it("changes the floor only at stairs and elevators", () => {
    const result = find(venue, "a", "c");
    expect(result.kind === "route" && result.route.maneuvers.map(({ floorId, connector }) => [floorId, connector]).filter(([, connector]) => connector)).toEqual([["g", "stairs"]]);
    expect(find(venue, "a", "c", true).kind).toBe("no-way");
    expect(find({ ...venue, connectors: [] }, "a", "c").kind).toBe("no-way");
    expect(find({ ...venue, connectors: [{ id: "e", kind: "elevator", name: "Elevator", stops: [stop("g"), stop("u")] }] }, "a", "c", true).kind).toBe("route");
  });

  it("invents no way through a closed passage or between separate networks", () => {
    const paths = [path("w1", "g", 0.1, 0.4), path("w2", "g", 0.6, 0.9), path("wu", "u", 0.1, 0.9)];
    const result = find({ ...venue, paths, connectors: [] }, "a", "b");
    expect(result).toEqual({ kind: "no-way" });
    expect(panelRouteMessage({ kind: "no-way" })).toBe("Kein begehbarer Weg zwischen diesen Räumen gefunden.");
  });

  it("names what is missing", () => {
    const message = (from: string, to: string, map = venue) => {
      const result = find(map, from, to);
      return result.kind === "route" ? "route" : panelRouteMessage(result);
    };
    expect(message("a", "a2")).toBe("Beide Panels sind im selben Raum.");
    expect(message("a", "none")).toBe("Für „Panel none“ ist kein Raum im Gebäudeplan eingetragen.");
    expect(message("old", "a")).toMatch(/„Panel old“ ist kein Raum/);
    expect(message("a", "b", { ...venue, rooms: [room("A", "g", 0.2, []), room("B", "g", 0.8)] })).toBe("Für den Raum „Room A“ ist noch kein Eingang eingetragen.");
    // A panel of another event is not in this program.
    expect(message("a", "foreign")).toBe("Dieses Panel gehört nicht zum Programm dieser Veranstaltung.");
  });

  it("does not need the boundary or GPS, and gives the same result every time", () => {
    expect(find(venue, "a", "b")).toEqual(find(structuredClone(venue), "a", "b"));
  });
});

describe("the checklist for organizers", () => {
  const area = { id: "v", points: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }] };
  it("is empty for a complete map", () => {
    expect(navigationProblems({ ...venue, boundary: { confirmed: true, areas: [area], excluded: [] } })).toEqual([]);
  });
  it("names missing entrances, walkways, connections and the confirmation", () => {
    expect(navigationProblems(emptyVenueMap()).join(" ")).toMatch(/boundary is missing.*no locations.*no walkways/);
    const broken = { ...venue, connectors: [], rooms: [room("A", "g", 0.2, []), room("B", "g", 0.8, [{ x: 0.8, y: 0.1 }]), room("C", "u", 0.8)], boundary: { confirmed: false, areas: [area], excluded: [] } };
    const problems = navigationProblems(broken).join(" ");
    expect(problems).toMatch(/not confirmed/);
    expect(problems).toMatch(/No entrance: Room A\./);
    expect(problems).toMatch(/No walkway within 3 m of an entrance: Room B\./);
    expect(navigationProblems({ ...venue, connectors: [] }).join(" ")).toMatch(/Not connected with the other rooms: Room C\./);
  });
});
