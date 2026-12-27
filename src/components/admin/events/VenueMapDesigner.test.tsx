import { renderToString } from "react-dom/server";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyVenueMap, VenueMapSchema } from "@/types/schemas/event/venue-map";
import VenueMapDesigner from "./VenueMapDesigner";

type Point = { lat: number; lng: number };
type MapProps = { onDrag?: (phase: string, from: Point, to: Point) => boolean; floorLabel?: string; rooms: { name: string }[]; onSelect: (id: string) => void; onMapClick: (point: { lat: number; lng: number }) => void; onMoveLocation?: (id: string, to: { lat: number; lng: number }) => void; locations: { id: string }[] };
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => (props: MapProps) => { shown.props = props; return <div data-testid="map" />; } }));
const mapProps = () => shown.props as MapProps;

const METER = 360 / 40_075_017;
const tap = (east: number, north: number) => act(() => mapProps().onMapClick({ lat: north * METER, lng: east * METER }));
const at = (east: number, north: number) => ({ lat: north * METER, lng: east * METER });
const drag = (from: Point, to: Point) => {
  let used: boolean | undefined;
  for (const phase of ["start", "move", "end"]) act(() => { if (used !== false) used = mapProps().onDrag?.(phase, from, phase === "start" ? from : to); });
  return used;
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const request = vi.fn();
const save = async () => {
  click("Save map");
  await waitFor(() => expect(screen.getByText(/Map saved/)).toBeTruthy());
  return JSON.parse(request.mock.calls.at(-1)?.[1].body).map;
};
const show = (canWrite = true) => render(<VenueMapDesigner eventId={7} revision="r1" initial={emptyVenueMap()} address={null} canWrite={canWrite} />);

beforeEach(() => {
  request.mockReset().mockImplementation(async () => Response.json({ revision: "r2" }));
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VenueMapDesigner", () => {
  it("starts with a ground floor and nothing to save", () => {
    show();
    expect(screen.getByRole("tab", { name: "Ground floor" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save map" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("leaves the slow navigation check to the browser", () => {
    const html = renderToString(<VenueMapDesigner eventId={7} revision="r1" initial={emptyVenueMap()} address={null} canWrite />);
    expect(html).toContain("Venue map");
    expect(html).not.toContain("Navigation between sessions");
    show();
    expect(screen.getByText(/Navigation between sessions is not ready/)).toBeTruthy();
  });

  it("sends the revision it last saw, and keeps the changes when someone else was faster", async () => {
    show();
    click("Add floor");
    await save();
    expect(JSON.parse(request.mock.calls[0][1].body).revision).toBe("r1");
    click("Add floor");
    request.mockResolvedValueOnce(Response.json({ error: "Someone else has changed this map" }, { status: 409 }));
    click("Save map");
    await waitFor(() => expect(screen.getByText(/Someone else has changed this map/)).toBeTruthy());
    expect(JSON.parse(request.mock.calls[1][1].body).revision).toBe("r2");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("builds two floors with a location, joined walkways and stairs", async () => {
    show();
    click("Add floor");
    fireEvent.click(screen.getByRole("tab", { name: "Ground floor" }));
    click("Location");
    tap(0, 18);
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Location 1");
    click("Walkway");
    tap(-30, 0);
    tap(30, 0);
    click("Finish line");
    tap(0, 18);
    // 20 cm off: snaps to the first walkway.
    tap(0, 0.2);
    click("Finish line");
    click("Stairs");
    tap(30, 0);

    const map = await save();
    expect(VenueMapSchema.safeParse(map).success).toBe(true);
    expect(map.floors.map(({ name }: { name: string }) => name)).toEqual(["Ground floor", "Floor 1"]);
    expect(map.locations[0]).toMatchObject({ floorId: "ground", x: 0.5 });
    expect(map.paths).toHaveLength(2);
    expect(map.paths[1].points[1].y).toBeCloseTo(0.5, 6);
    expect(map.connectors[0]).toMatchObject({ kind: "stairs", name: "Stairs" });
    expect(map.connectors[0].stops).toHaveLength(2);
  });

  it("draws rooms that belong to no location, and links one on request", async () => {
    show();
    click("Room");
    tap(-20, 15);
    tap(-10, 5);
    expect(document.activeElement).toBe(screen.getByLabelText("Room name"));
    fireEvent.change(screen.getByLabelText("Room name"), { target: { value: "Storage" } });
    click("Room");
    // 20 cm off: shares the wall of the first room.
    tap(-9.8, 15.1);
    tap(5, 5.1);
    act(() => mapProps().onMoveLocation?.("corner:1", { lat: 15 * METER, lng: 8 * METER }));
    fireEvent.change(screen.getByLabelText("Room name"), { target: { value: "Panel room" } });
    fireEvent.click(screen.getByLabelText("Visitors can go here"));

    const map = await save();
    expect(VenueMapSchema.safeParse(map).success).toBe(true);
    const [storage, panel] = map.rooms;
    expect(storage).toMatchObject({ name: "Storage", locationId: null });
    expect(storage.points).toHaveLength(4);
    expect(panel.points[0]).toEqual(storage.points[1]);
    expect(panel.points[2].x).toBeCloseTo(0.5 + 8 / 60, 5);
    expect(map.locations).toEqual([expect.objectContaining({ id: panel.locationId, name: "Panel room" })]);
  });

  it("says what the white area is, and draws a room with one drag", async () => {
    show();
    expect(mapProps().floorLabel).toBe("Ground floor, 60 × 36 m");
    expect(screen.getByText(/white area is the whole floor/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Whole floor" })).toBeTruthy();
    expect(drag(at(0, 0), at(5, 5))).toBe(false);
    click("Draw first room");
    act(() => { mapProps().onDrag?.("move", at(-20, 15), at(-11, 9)); });
    expect(mapProps().rooms).toEqual([expect.objectContaining({ name: "9 × 6 m" })]);
    // A second finger: the map is moved instead.
    act(() => { mapProps().onDrag?.("cancel", at(-20, 15), at(-11, 9)); });
    expect(mapProps().rooms).toEqual([]);
    // A slip of the finger draws nothing.
    drag(at(-20, 15), at(-19.9, 14.9));
    expect(mapProps().rooms).toEqual([]);
    drag(at(-20, 15), at(-11, 9));
    expect(screen.getByRole("heading", { name: "Room, 9 × 6 m" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Whole floor" })).toBeNull();
    expect(screen.queryByText(/white area/)).toBeNull();
    expect((await save()).rooms).toHaveLength(1);
  });

  it("moves a room with its location, but not off the plan", async () => {
    show();
    click("Room");
    drag(at(-20, 15), at(-10, 5));
    fireEvent.click(screen.getByLabelText("Visitors can go here"));
    drag(at(-15, 10), at(-5, 0));
    let map = await save();
    expect(map.rooms[0].points[0].x).toBeCloseTo(20 / 60, 5);
    expect(map.locations[0].x).toBeCloseTo(25 / 60, 5);
    drag(at(-5, 0), at(-30, 0));
    drag(at(-25, 0), at(-30, 0));
    map = await save();
    expect(VenueMapSchema.safeParse(map).success).toBe(true);
    expect(map.rooms[0].points[0].x).toBe(0);
    expect(map.rooms[0].points[1].x).toBeCloseTo(10 / 60, 5);
  });

  it("closes a free shape at its first corner", async () => {
    show();
    click("Room");
    click("Other shape");
    for (const [east, north] of [[-20, 15], [0, 15], [0, 5], [-10, 5], [-10, -5], [-20, -5], [-20, 15.1]]) tap(east, north);
    expect((await save()).rooms[0].points).toHaveLength(6);
  });

  it("takes back one step at a time, a typed name as a whole", () => {
    show();
    const undo = () => screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    expect(undo().disabled).toBe(true);
    click("Room");
    drag(at(-20, 15), at(-10, 5));
    const name = screen.getByLabelText("Room name") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "S" } });
    fireEvent.change(name, { target: { value: "Storage" } });
    fireEvent.click(undo());
    expect((screen.getByLabelText("Room name") as HTMLInputElement).value).toBe("");
    fireEvent.click(undo());
    expect(mapProps().rooms).toEqual([]);
    expect(undo().disabled).toBe(true);
  });

  it("keeps the drawn room when its location is deleted", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    show();
    click("Room");
    tap(-20, 15);
    tap(-10, 5);
    click("Location");
    tap(-15, 10);
    fireEvent.click(screen.getByLabelText("Visitors can go here"));
    const map = await save();
    expect(map.locations).toEqual([]);
    expect(map.rooms).toEqual([expect.objectContaining({ name: "Room 1", locationId: null })]);
  });

  it("deletes a floor together with everything on it", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    show();
    click("Add floor");
    click("Room");
    tap(-20, 15);
    tap(-10, 5);
    click("Location");
    tap(0, 0);
    click("Elevator");
    tap(5, 5);
    click("Done");
    click("Delete floor");
    const map = await save();
    expect(map.floors).toHaveLength(1);
    expect(map.locations).toEqual([]);
    expect(map.rooms).toEqual([]);
    expect(map.connectors[0].stops).toHaveLength(1);
  });

  it("places the building on the earth with one GPS point and a direction", async () => {
    show();
    click("GPS point");
    tap(-30, 18);
    // Not part of the map without coordinates.
    expect((screen.getByRole("button", { name: "Save map" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "95" } });
    expect(screen.getByText("Enter a number from -85 to 85.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "52.516300, 13.377700" } });
    expect((screen.getByLabelText("Longitude") as HTMLInputElement).value).toBe("13.377700");
    expect(screen.getByText(/GPS is not active yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Direction of the top edge/), { target: { value: "90" } });
    expect(screen.getByText(/GPS is active/)).toBeTruthy();
    const map = await save();
    expect(VenueMapSchema.safeParse(map).success).toBe(true);
    expect(map.gps).toMatchObject({ rotation: 90, points: [{ floorId: "ground", lat: 52.5163, lng: 13.3777 }] });
    expect(map.gps.points[0].x).toBeCloseTo(0, 6);
    click("Delete GPS point");
    expect((await save()).gps).toBeNull();
  });

  it("compares two GPS points with the width of the plan", () => {
    show();
    const add = (east: number, coordinates: string) => {
      click("GPS point");
      tap(east, 0);
      fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: coordinates } });
    };
    add(-30, "0.00001, 0.00001");
    // 60 m on the plan, about 45 m on the earth.
    add(30, "0.00001, 0.00041");
    expect(screen.getByText(/GPS is active, but the GPS points are 45 m apart on the earth and 60 m apart on the plan/)).toBeTruthy();
    expect(screen.queryByLabelText(/Direction of the top edge/)).toBeNull();
    expect((screen.getByRole("button", { name: "GPS point" }) as HTMLButtonElement).disabled).toBe(true);
    click("Undo");
    expect(screen.getByText(/GPS is not active yet/)).toBeTruthy();
  });

  it("adds entrances to the wall of a room and keeps them there", async () => {
    show();
    click("Room");
    drag(at(-20, 15), at(-10, 5));
    click("Entrance");
    // 1 m inside and 1 m outside of the lower wall, then far away from every room.
    tap(-15, 6);
    tap(-12, 4);
    tap(20, -10);
    click("Done");
    let [room] = (await save()).rooms;
    expect(room.doors.map(({ x, y }: { x: number; y: number }) => [Math.round((x - 0.5) * 60), Math.round((0.5 - y) * 36)])).toEqual([[-15, 5], [-12, 5]]);
    act(() => mapProps().onSelect(`door:${room.id}:0`));
    drag(at(-15, 10), at(-5, 10));
    act(() => mapProps().onMoveLocation?.(`door:${room.id}:1`, at(1, 8)));
    click("Delete entrance 1");
    const map = await save();
    [room] = map.rooms;
    expect(room.doors).toHaveLength(1);
    expect(room.doors[0].x).toBeCloseTo(0.5, 5);
    expect(room.doors[0].y).toBeCloseTo(0.5 - 8 / 36, 5);
    expect(VenueMapSchema.safeParse(map).success).toBe(true);
  });

  it("draws the venue boundary, which counts only after a confirmation", async () => {
    show();
    fireEvent.click(screen.getByRole("tab", { name: "Outside" }));
    expect((screen.getByRole("button", { name: "Draw excluded area" }) as HTMLButtonElement).disabled).toBe(true);
    const draw = (name: string, corners: [number, number][]) => {
      click(name);
      for (const [east, north] of corners) tap(east, north);
      click("Finish area");
    };
    draw("Draw area", [[-50, -30], [50, -30], [50, 30], [-50, 30]]);
    draw("Draw excluded area", [[0, 0], [10, 0], [10, 10]]);
    let map = await save();
    expect(map.boundary).toMatchObject({ confirmed: false, areas: [{ points: expect.any(Array) }], excluded: [{ points: expect.any(Array) }] });
    expect(map.boundary.areas[0].points).toHaveLength(4);
    click("Confirm boundary");
    map = await save();
    expect(map.boundary.confirmed).toBe(true);
    expect(VenueMapSchema.safeParse(map).success).toBe(true);
    // Any change takes the confirmation back.
    click("Area 1");
    act(() => mapProps().onMoveLocation?.("boundary:1", at(60, -30)));
    map = await save();
    expect(map.boundary.confirmed).toBe(false);
    expect(map.boundary.areas[0].points[1].lng).toBeCloseTo(60 * METER, 9);
    // Lines that cross cannot be confirmed.
    act(() => mapProps().onMoveLocation?.("boundary:1", at(0, 60)));
    expect((screen.getByRole("button", { name: "Confirm boundary" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers the outline of a site plan as a draft, without confirming it", async () => {
    render(<VenueMapDesigner eventId={7} revision="r1" initial={{ ...emptyVenueMap(), outdoor: { plan: { url: "https://example.com/plan.png", aspect: 0.5, lat: 0, lng: 0, widthMeters: 100, rotation: 0 }, locations: [] } }} address={null} canWrite />);
    fireEvent.click(screen.getByRole("tab", { name: "Outside" }));
    click("Start with outline: Site plan");
    const { boundary } = await save();
    expect(boundary.confirmed).toBe(false);
    expect(boundary.areas[0].points[0].lng).toBeCloseTo(-50 * METER, 8);
    expect(boundary.areas[0].points[0].lat).toBeCloseTo(25 * METER, 8);
  });

  it("lists what navigation still needs, but saves anyway, and sends nothing before that", async () => {
    show();
    const missing = () => screen.getByRole("list", { name: "Missing for navigation" }).textContent;
    expect(missing()).toMatch(/boundary is missing/);
    click("Room");
    drag(at(-20, 15), at(-10, 5));
    fireEvent.click(screen.getByLabelText("Visitors can go here"));
    await waitFor(() => expect(missing()).toMatch(/No entrance: /));
    expect(request).not.toHaveBeenCalled();
    await save();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps everything locked with read-only access", () => {
    show(false);
    expect((screen.getByRole("button", { name: "Location" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mapProps().onMoveLocation).toBeUndefined();
    expect(mapProps().onDrag).toBeUndefined();
  });
});
