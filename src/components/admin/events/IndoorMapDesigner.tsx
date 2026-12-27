"use client";
import { type ReactNode, useDeferredValue, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Map as MapLibre } from "maplibre-gl";
import QRCode from "react-qr-code";
import { Alert, Box, Button, Checkbox, FormControlLabel, Grid, List, ListItemButton, ListItemText, Paper, Stack, Switch, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { Add, AddLocationAlt, Delete, Download, Elevator, MeetingRoom, SensorDoor, MyLocation, Route, Stairs } from "@mui/icons-material";
import { closestOnSegment, connectorPhrase, localToPosition, moveCorner, onOutline, pointToSpot, roomArea, roomAt, roomCenter, roomShape, roomSize, spotToPoint, toLocal, unreachableLocations, type Local } from "@/lib/events/indoor";
import { gpsState } from "@/lib/events/gps";
import type { Point } from "@/lib/events/navigation";
import type { MapDrag } from "@/components/events/map/VenueMap";
import { mapRooms } from "@/components/events/map/rooms";
import type { VenueConnector, VenueFloor, VenueMap as VenueMapData, VenueRoom } from "@/types/schemas/event/venue-map";
import GpsPointPanel, { GpsStatus } from "./GpsPointPanel";
import { newId } from "./page-editor/blocks";
import { uploadPlanImage } from "./venue-map-upload";

const VenueMap = dynamic(() => import("@/components/events/map/VenueMap"), { ssr: false });

type Tool = "room" | "door" | "location" | "walkway" | "gps" | VenueConnector["kind"];
type Spot = { x: number; y: number };
const HINTS: Record<Exclude<Tool, "room">, string> = {
  door: "Tap every door that visitors may use. The entrance snaps to the wall of the room.",
  location: "Tap a spot that has no room of its own, such as the registration desk.",
  walkway: "Tap along the corridor, point by point. Lines that cross or touch are connected. Lead it past every entrance, at most 3 m away.",
  gps: "Tap a spot whose coordinates you can look up, for example a corner of the building.",
  stairs: "Tap the plan where the stairs are.",
  elevator: "Tap the plan where the elevator is.",
};
/** How close a tap must be to a walkway, in screen pixels. */
const TAP_PIXELS = 14;
/** Smaller areas are slips of the finger, in square meters. */
const MIN_ROOM = 0.5;
/** Marks the handles of the selected room. Real ids contain no colon. */
const CORNER = "corner:";
/** Followed by the id of the room and the number of the entrance. */
const DOOR = "door:";
const doorOf = (id: string) => {
  const [, roomId, index] = id.split(":");
  return { roomId, index: Number(index) };
};
/** A tap further away from every room is no entrance, in meters. */
const DOOR_REACH = 2;
const button = { minHeight: 44 };
/** Squares of a round size, at most 15 along the longer side. */
const gridSize = ({ widthMeters, aspect }: VenueFloor) =>
  [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(size => Math.max(widthMeters, widthMeters * aspect) / size <= 15) ?? 10_000;

function Panel({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  return <Paper variant="outlined" sx={{ p: 2 }}>
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography variant="subtitle1" component="h2">{title}</Typography>
        {onClose && <Button onClick={onClose} sx={button}>Done</Button>}
      </Stack>
      {children}
    </Stack>
  </Paper>;
}

export default function IndoorMapDesigner({ eventId, map, onChange, canWrite, busy, run }: {
  eventId: number; map: VenueMapData; onChange: (update: (old: VenueMapData) => VenueMapData) => void; canWrite: boolean; busy: boolean;
  /** Runs a task with the page's busy state and error message. */
  run: (task: () => Promise<void>) => void;
}) {
  const canvas = useRef<MapLibre | null>(null);
  const code = useRef<HTMLDivElement>(null);
  const [floorId, setFloorId] = useState(map.floors[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  const [freeShape, setFreeShape] = useState(false);
  const [draft, setDraft] = useState<Spot[]>([]);
  /** The selected room while it is being dragged. */
  const [preview, setPreview] = useState<{ points: Spot[]; whole: boolean } | null>(null);
  /** The room just drawn: its name field gets the focus. */
  const [newRoomId, setNewRoomId] = useState<string | null>(null);
  const floorIndex = Math.max(0, map.floors.findIndex(({ id }) => id === floorId));
  const floor = map.floors[floorIndex];
  const connector = map.connectors.find(({ id }) => id === selectedId);
  const path = map.paths.find(({ id }) => id === selectedId);
  /** A new GPS point is part of the map only once it has coordinates. */
  const [newGps, setNewGps] = useState<(Spot & { id: string; floorId: string }) | null>(null);
  const gpsPoints = map.gps?.points ?? [];
  const gpsPoint = gpsPoints.find(({ id }) => id === selectedId);
  const gpsSpot = gpsPoint ?? (newGps?.id === selectedId ? newGps : undefined);
  const gps = useMemo(() => gpsState(map), [map]);
  // A room and its location are one thing for the organizer, no matter which of them was tapped.
  const room = map.rooms.find(({ id, locationId }) => id === selectedId || (selectedId && locationId === selectedId));
  const location = map.locations.find(({ id }) => id === (room ? room.locationId : selectedId));
  const bigEnough = (points: Spot[]) => roomArea(points) * floor.widthMeters ** 2 * floor.aspect >= MIN_ROOM;
  const canFinish = tool === "room" ? draft.length > 2 && bigEnough(draft) : draft.length > 1;
  const isEmpty = !floor.url && ![...map.rooms, ...map.locations, ...map.paths].some(item => item.floorId === floor.id);
  // Compares all walkways with each other, so it may lag behind while typing or dragging.
  // Null while the server renders: this work belongs in the organizer's browser.
  const settled = useDeferredValue<VenueMapData | null>(map, null);
  const cutOff = useMemo(() => settled?.paths.length ? unreachableLocations(settled) : [], [settled]);

  const plan = useMemo(() => ({ url: floor.url, lat: 0, lng: 0, widthMeters: floor.widthMeters || 1, aspect: floor.aspect, rotation: 0 }), [floor]);
  const pins = useMemo(() => [
    ...map.locations.filter(item => item.floorId === floor.id).map(({ id, name, x, y }) => ({ id, name, ...spotToPoint(floor, { x, y }) })),
    ...map.connectors.flatMap(({ id, name, kind, stops }) => stops.filter(stop => stop.floorId === floor.id).map(stop => ({ id, name, kind, ...spotToPoint(floor, stop) }))),
    ...[...(map.gps?.points ?? []), ...(newGps && newGps.id === selectedId && !map.gps?.points.some(({ id }) => id === newGps.id) ? [newGps] : [])]
      .filter(item => item.floorId === floor.id).map(({ id, x, y }) => ({ id, name: "GPS point", kind: "gps" as const, ...spotToPoint(floor, { x, y }) })),
    ...map.rooms.filter(item => item.floorId === floor.id && !(preview?.whole && item.id === room?.id))
      .flatMap(({ id, doors }) => doors.map((door, index) => ({ id: `${DOOR}${id}:${index}`, name: `Entrance ${index + 1}`, kind: "door" as const, ...spotToPoint(floor, door) }))),
    ...(room && canWrite && !preview?.whole ? room.points.map((point, index) => ({ id: `${CORNER}${index}`, name: `Corner ${index + 1}`, kind: "corner" as const, ...spotToPoint(floor, point) })) : []),
  ], [map.locations, map.connectors, map.rooms, map.gps, newGps, selectedId, floor, room, canWrite, preview?.whole]);
  const roomId = room?.id;
  const rooms = useMemo(() => {
    // While a room is drawn or dragged, its label shows the size.
    const changing = (id: string, points: Spot[]): VenueRoom => ({ id, floorId: floor.id, name: roomSize(floor, points), locationId: null, points, doors: [] });
    const shape = tool === "room" ? roomShape(draft) : [];
    return mapRooms([
      ...map.rooms.map(item => preview && item.id === roomId ? changing(item.id, preview.points) : item),
      ...(shape.length > 2 ? [changing("draft", shape)] : []),
    ], floor, shape.length > 2 ? "draft" : selectedId);
  }, [map.rooms, floor, selectedId, roomId, preview, tool, draft]);
  const paths = useMemo(() => [
    ...map.paths.filter(item => item.floorId === floor.id).map(({ id, points }) => ({ points, active: id === selectedId })),
    { points: draft, active: true },
  ].map(({ points, active }) => ({ active, line: points.map(point => localToPosition(toLocal(floor, point))) })), [map.paths, floor, draft, selectedId]);

  const updateFloor = (patch: Partial<VenueFloor>) => onChange(old => ({ ...old, floors: old.floors.map(item => item.id === floor.id ? { ...item, ...patch } : item) }));
  const updateLocation = (id: string, patch: { name?: string; description?: string; x?: number; y?: number }) =>
    onChange(old => ({ ...old, locations: old.locations.map(item => item.id === id ? { ...item, ...patch } : item) }));
  const updateConnector = (id: string, patch: Partial<VenueConnector>) =>
    onChange(old => ({ ...old, connectors: old.connectors.map(item => item.id === id ? { ...item, ...patch } : item) }));

  const updateRoom = (id: string, patch: Partial<VenueRoom>) =>
    onChange(old => ({ ...old, rooms: old.rooms.map(item => item.id === id ? { ...item, ...patch } : item) }));

  const updateGpsPoint = (spot: Spot & { id: string; floorId: string }, patch: Partial<Point & Spot>) => onChange(old => {
    const points = old.gps?.points ?? [];
    const { id, floorId: on, x, y } = spot;
    const changed = points.some(item => item.id === id) ? points.map(item => item.id === id ? { ...item, ...patch } : item)
      : points.length < 2 && patch.lat !== undefined && patch.lng !== undefined ? [...points, { id, floorId: on, x, y, lat: patch.lat, lng: patch.lng }] : points;
    return changed.length ? { ...old, gps: { rotation: old.gps?.rotation ?? null, points: changed } } : old;
  });
  const keepGpsPoints = (old: VenueMapData, keep: (point: { id: string; floorId: string }) => boolean): VenueMapData["gps"] => {
    const points = old.gps?.points.filter(keep) ?? [];
    return old.gps && points.length ? { ...old.gps, points } : null;
  };

  const choose = (next: Tool | null) => {
    setTool(next);
    setDraft([]);
    setPreview(null);
    if (next) setSelectedId(null);
  };
  const showFloor = (id: string) => {
    choose(null);
    setSelectedId(null);
    setFloorId(id);
  };

  // At the equator, a 512 px map tile of zoom 0 spans the whole earth.
  const tapMeters = () => TAP_PIXELS * 40_075_017 / 512 / 2 ** (canvas.current?.getZoom() ?? 20);
  /** Lines a corner up with the corners nearby, so walls are straight and neighbouring rooms share them. */
  const align = (spot: Spot, except?: string, own: Spot[] = []) => {
    const corners = [...own, ...map.rooms.filter(item => item.floorId === floor.id && item.id !== except).flatMap(({ points }) => points), { x: 0, y: 0 }, { x: 1, y: 1 }];
    const reach = tapMeters() / floor.widthMeters;
    const nearest = (value: number, others: number[], limit: number) =>
      others.reduce((best, other) => Math.abs(other - value) < Math.min(limit, best === value ? limit : Math.abs(best - value)) ? other : best, value);
    return { x: nearest(spot.x, corners.map(({ x }) => x), reach), y: nearest(spot.y, corners.map(({ y }) => y), reach / floor.aspect) };
  };
  /** Closest spot on a walkway of this floor, if the tap was near enough. */
  const nearestWalkway = (at: Local) => {
    const reach = tapMeters();
    let best: { id: string; at: Local; gap: number } | null = null;
    for (const { id, points } of map.paths.filter(item => item.floorId === floor.id)) {
      const line = points.map(point => toLocal(floor, point));
      for (let index = 1; index < line.length; index++) {
        const near = closestOnSegment(at, line[index - 1], line[index]);
        const gap = Math.hypot(near[0] - at[0], near[1] - at[1]);
        if (gap <= reach && (!best || gap < best.gap)) best = { id, at: near, gap };
      }
    }
    return best;
  };
  /** With a room, the location takes over its name and belongs to it. */
  const addLocation = (id: string, spot: Spot, owner: VenueRoom | null) => onChange(old => ({
    ...old,
    locations: [...old.locations, { id, name: owner?.name.trim() || `${owner ? "Room" : "Location"} ${old.locations.length + 1}`, description: "", floorId: floor.id, ...spot }],
    rooms: old.rooms.map(item => item.id === owner?.id ? { ...item, locationId: id } : item),
  }));
  const addRoom = (points: Spot[]) => {
    const id = newId();
    onChange(old => ({ ...old, rooms: [...old.rooms, { id, floorId: floor.id, name: "", locationId: null, points, doors: [] }] }));
    choose(null);
    setSelectedId(id);
    setNewRoomId(id);
  };
  const tap = (point: Point) => {
    const spot = pointToSpot(floor, point);
    const near = nearestWalkway(toLocal(floor, spot));
    if (!tool) return setSelectedId(near?.id ?? roomAt(map.rooms, floor.id, spot)?.id ?? null);
    if (tool === "room") {
      if (!freeShape) {
        const corners = [...draft, align(spot)];
        if (corners.length < 2) return setDraft(corners);
        if (bigEnough(roomShape(corners))) addRoom(roomShape(corners));
        return;
      }
      const corner = align(spot, undefined, draft);
      // Tapping the first corner again closes the shape.
      if (canFinish && corner.x === draft[0].x && corner.y === draft[0].y) return addRoom(draft);
      return setDraft([...draft, corner]);
    }
    if (tool === "walkway") {
      // Snaps to walkways, so junctions meet exactly.
      const [lng, lat] = near ? localToPosition(near.at) : [point.lng, point.lat];
      return setDraft(old => [...old, pointToSpot(floor, { lat, lng })]);
    }
    if (tool === "door") {
      const inside = roomAt(map.rooms, floor.id, spot);
      const nearest = (inside ? [inside] : map.rooms.filter(item => item.floorId === floor.id))
        .map(item => ({ item, ...onOutline(floor, item.points, spot) })).sort((a, b) => a.meters - b.meters)[0];
      // The tool stays active: a room often has more than one door.
      if (nearest && nearest.item.doors.length < 20 && (inside || nearest.meters <= Math.max(DOOR_REACH, tapMeters()))) {
        updateRoom(nearest.item.id, { doors: [...nearest.item.doors, nearest.spot] });
      }
      return;
    }
    const id = newId();
    if (tool === "location") {
      const around = roomAt(map.rooms, floor.id, spot);
      addLocation(id, spot, around?.locationId ? null : around);
    } else if (tool === "gps") setNewGps({ id, floorId: floor.id, ...spot });
    else onChange(old => ({ ...old, connectors: [...old.connectors, {
      id, kind: tool, name: tool === "stairs" ? "Stairs" : "Elevator",
      // Stairwells and shafts are usually above each other.
      stops: old.floors.map(item => ({ floorId: item.id, ...spot })),
    }] }));
    choose(null);
    setSelectedId(id);
  };
  const tapPin = (id: string) => {
    if (id.startsWith(CORNER)) return;
    const pin = pins.find(item => item.id === id);
    if (tool && pin) tap(pin);
    else setSelectedId(id.startsWith(DOOR) ? doorOf(id).roomId : id);
  };
  const reshape = (id: string, to: Point) => room && moveCorner(room.points, Number(id.slice(CORNER.length)), align(pointToSpot(floor, to), room.id));
  const dragPin = (id: string, to: Point) => {
    const points = id.startsWith(CORNER) && reshape(id, to);
    if (points) setPreview({ points, whole: false });
  };
  /** Draws a rectangle or moves the selected room. */
  const drag: MapDrag = (phase, from, to) => {
    const [start, end] = [pointToSpot(floor, from), pointToSpot(floor, to)];
    if (tool === "room" && !freeShape) {
      const corners = [align(start), align(end)];
      if (phase === "move") setDraft(corners);
      if (phase === "cancel") setDraft([]);
      if (phase === "end") {
        if (bigEnough(roomShape(corners))) addRoom(roomShape(corners));
        else setDraft([]);
      }
      return true;
    }
    if (tool || !room || roomAt(map.rooms, floor.id, start)?.id !== room.id) return false;
    if (phase === "cancel") setPreview(null);
    if (phase === "move" || phase === "end") {
      const within = (by: number, values: number[]) => Math.max(-Math.min(...values), Math.min(1 - Math.max(...values), by));
      const first = align({ x: room.points[0].x + end.x - start.x, y: room.points[0].y + end.y - start.y }, room.id);
      const x = within(first.x - room.points[0].x, room.points.map(point => point.x));
      const y = within(first.y - room.points[0].y, room.points.map(point => point.y));
      // Subtracting may leave the plan by a rounding error.
      const shift = <T extends Spot>(item: T): T => ({ ...item, x: Math.min(1, Math.max(0, item.x + x)), y: Math.min(1, Math.max(0, item.y + y)) });
      const points = room.points.map(shift);
      if (phase === "move") setPreview({ points, whole: true });
      else {
        setPreview(null);
        onChange(old => ({
          ...old,
          rooms: old.rooms.map(item => item.id === room.id ? { ...item, points, doors: item.doors.map(shift) } : item),
          locations: old.locations.map(item => item.id === room.locationId ? shift(item) : item),
        }));
      }
    }
    return true;
  };
  const movePin = (id: string, to: Point) => {
    const spot = pointToSpot(floor, to);
    if (id.startsWith(CORNER)) {
      setPreview(null);
      const points = reshape(id, to);
      if (!room || !points) return;
      // A room without area keeps its old shape.
      if (roomArea(points) <= 1e-6) return updateRoom(room.id, { points: [...room.points] });
      // The entrances stay in the wall.
      return updateRoom(room.id, { points, doors: room.doors.map(door => onOutline(floor, points, door).spot) });
    }
    if (id.startsWith(DOOR)) {
      const { roomId: owner, index } = doorOf(id);
      return onChange(old => ({ ...old, rooms: old.rooms.map(item => item.id === owner
        ? { ...item, doors: item.doors.map((door, at) => at === index ? onOutline(floor, item.points, spot).spot : door) } : item) }));
    }
    const moved = map.connectors.find(item => item.id === id);
    if (gpsSpot?.id === id || gpsPoints.some(item => item.id === id)) {
      if (newGps?.id === id) setNewGps({ ...newGps, ...spot });
      const point = gpsPoints.find(item => item.id === id);
      if (point) updateGpsPoint(point, spot);
    } else if (moved) updateConnector(id, { stops: moved.stops.map(stop => stop.floorId === floor.id ? { ...stop, ...spot } : stop) });
    else updateLocation(id, spot);
  };
  const finishWalkway = () => {
    const id = newId();
    onChange(old => ({ ...old, paths: [...old.paths, { id, floorId: floor.id, points: draft }] }));
    // The tool stays active: buildings have more than one corridor.
    setDraft([]);
  };

  const deleteLocation = (withRoom: boolean) => {
    if (location && !window.confirm(withRoom || !room ? `Delete "${location.name}"? Sessions keep the name as plain text.`
      : `Remove "${location.name}" as a destination? The room stays on the plan. Description and position code are removed, and sessions keep the name as plain text.`)) return;
    onChange(old => ({
      ...old,
      locations: old.locations.filter(({ id }) => id !== location?.id),
      rooms: old.rooms.filter(({ id }) => !withRoom || id !== room?.id).map(item => location && item.locationId === location.id ? { ...item, name: location.name, locationId: null } : item),
    }));
    setSelectedId(withRoom ? null : room?.id ?? null);
  };

  const addFloor = () => {
    const id = newId();
    // Floors of one building usually have the same outline.
    onChange(old => ({ ...old, floors: [...old.floors, { ...old.floors[old.floors.length - 1], id, name: `Floor ${old.floors.length}`, url: null }] }));
    showFloor(id);
  };
  const deleteFloor = () => {
    if (!window.confirm(`Delete "${floor.name}" with all its rooms, locations and walkways?`)) return;
    const gone = (item: { floorId: string }) => item.floorId === floor.id;
    onChange(old => ({
      ...old,
      floors: old.floors.filter(({ id }) => id !== floor.id),
      locations: old.locations.filter(item => !gone(item)),
      rooms: old.rooms.filter(item => !gone(item)),
      paths: old.paths.filter(item => !gone(item)),
      gps: keepGpsPoints(old, item => !gone(item)),
      connectors: old.connectors.map(item => ({ ...item, stops: item.stops.filter(stop => !gone(stop)) })).filter(({ stops }) => stops.length),
    }));
    showFloor(map.floors.find(({ id }) => id !== floor.id)?.id ?? "");
  };
  const moveFloor = (by: 1 | -1) => onChange(old => {
    const floors = [...old.floors];
    [floors[floorIndex], floors[floorIndex + by]] = [floors[floorIndex + by], floors[floorIndex]];
    return { ...old, floors };
  });
  const uploadPlan = (file: File) => run(async () => {
    const image = await uploadPlanImage(eventId, file);
    updateFloor(image);
  });
  const downloadCode = (name: string) => {
    const svg = code.current?.querySelector("svg");
    if (!svg) return;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `position-code-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const tools: [Tool, string, typeof Route, boolean][] = [
    ["room", "Room", MeetingRoom, map.rooms.length >= 300],
    ["door", "Entrance", SensorDoor, !map.rooms.some(item => item.floorId === floor.id)],
    ["location", "Location", AddLocationAlt, map.locations.length >= 200],
    ["walkway", "Walkway", Route, map.paths.length >= 500],
    ["stairs", "Stairs", Stairs, map.connectors.length >= 50],
    ["elevator", "Elevator", Elevator, map.connectors.length >= 50],
    ["gps", "GPS point", MyLocation, gpsPoints.length >= 2],
  ];

  return <Stack spacing={2}>
    <Typography variant="body2" color="text.secondary">
      Draw the rooms of each floor and mark their entrances, then draw the corridors as walkways. Visitors are guided along the walkways from door to door. After saving, you can pick rooms for sessions in the schedule builder.
    </Typography>
    <Stack direction="row" alignItems="center" gap={1}>
      <Tabs value={floor.id} onChange={(_, id) => showFloor(id)} variant="scrollable" scrollButtons="auto" aria-label="Floors">
        {map.floors.map(({ id, name }) => <Tab key={id} value={id} label={name || "Unnamed"} sx={{ textTransform: "none" }} />)}
      </Tabs>
      <Button startIcon={<Add />} disabled={!canWrite || map.floors.length >= 20} onClick={addFloor} sx={{ ...button, flexShrink: 0 }}>Add floor</Button>
    </Stack>
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 8 }}>
        <Stack spacing={1}>
          <Stack direction="row" flexWrap="wrap" gap={1} role="group" aria-label="Add to the plan">
            {tools.map(([id, label, Icon, full]) => <Button key={id} variant={tool === id ? "contained" : "outlined"} aria-pressed={tool === id} startIcon={<Icon />} disabled={!canWrite || full}
              onClick={() => choose(tool === id ? null : id)} sx={button}>{label}</Button>)}
          </Stack>
          {tool && <Alert severity="info" sx={{ "& .MuiAlert-message": { flex: 1 } }}>
            <Stack spacing={1} alignItems="flex-start">
              {tool === "room" && <ToggleButtonGroup exclusive size="small" color="primary" aria-label="Shape of the room" value={freeShape ? "free" : "rectangle"}
                onChange={(_, value) => { if (value) { setFreeShape(value === "free"); setDraft([]); } }}>
                <ToggleButton value="rectangle" sx={{ ...button, textTransform: "none" }}>Rectangle</ToggleButton>
                <ToggleButton value="free" sx={{ ...button, textTransform: "none" }}>Other shape</ToggleButton>
              </ToggleButtonGroup>}
              <output>{tool !== "room" ? HINTS[tool] : freeShape ? "Tap every corner in turn. Tap the first corner again to finish."
                : draft.length === 1 ? "Now tap the opposite corner." : "Drag from one corner of the room to the opposite one, or tap both corners. Two fingers move the map."}</output>
              <Stack direction="row" flexWrap="wrap" gap={1}>
                {(tool === "walkway" || (tool === "room" && freeShape)) && <>
                  <Button variant="contained" disabled={!canFinish} onClick={() => tool === "room" ? addRoom(draft) : finishWalkway()} sx={button}>{tool === "room" ? "Finish room" : "Finish line"}</Button>
                  <Button color="inherit" disabled={!draft.length} onClick={() => setDraft(old => old.slice(0, -1))} sx={button}>Undo point</Button>
                </>}
                <Button color="inherit" onClick={() => choose(null)} sx={button}>{tool === "door" || (tool === "walkway" && !draft.length) ? "Done" : "Cancel"}</Button>
              </Stack>
            </Stack>
          </Alert>}
          <Box sx={{ position: "relative" }}>
          <VenueMap indoor viewKey={`${floor.id} ${floor.widthMeters} ${floor.aspect}`} plan={plan} locations={pins} rooms={rooms} paths={paths} floorLabel={`${floor.name || "Floor"}, ${roomSize(floor, [{ x: 0, y: 0 }, { x: 1, y: 1 }])}`} grid={floor.url ? undefined : gridSize(floor)}
            selectedId={location?.id ?? selectedId} onDrag={canWrite ? drag : undefined} onDragLocation={dragPin} onSelect={tapPin} onMapClick={tap}
            onReady={instance => { canvas.current = instance; }} onMoveLocation={canWrite && !tool ? movePin : undefined}
            sx={{ height: { xs: "55svh", md: "65vh" }, borderRadius: 2, ...(tool && { "& .maplibregl-canvas-container, & .venue-pin": { cursor: "crosshair" } }) }} />
            {isEmpty && !tool && canWrite && <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
              <Stack spacing={1} alignItems="center" sx={{ maxWidth: 270, p: 1, textAlign: "center", color: "#202124" }}>
                <Typography variant="body2">This white area is the whole floor. Draw the rooms inside it.</Typography>
                <Button variant="contained" startIcon={<MeetingRoom />} onClick={() => choose("room")} sx={{ ...button, pointerEvents: "auto" }}>Draw first room</Button>
              </Stack>
            </Box>}
          </Box>
          {cutOff.length > 0 && <Alert severity="warning">No walkway leads to {cutOff.slice(0, 5).map(({ name }) => name).join(", ")}{cutOff.length > 5 && ` and ${cutOff.length - 5} more`}. Visitors cannot get a route there.</Alert>}
        </Stack>
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Box component="fieldset" disabled={!canWrite} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          <Stack spacing={2}>
            {(room || location) && <Panel key={room?.id ?? location?.id} title={room ? `Room, ${roomSize(floor, preview?.points ?? room.points)}` : "Location"} onClose={() => setSelectedId(null)}>
              <TextField label={room ? "Room name" : "Name"} autoFocus={!!room && room.id === newRoomId} value={location?.name ?? room?.name ?? ""} slotProps={{ htmlInput: { maxLength: 80 } }}
                onChange={event => location ? updateLocation(location.id, { name: event.target.value }) : room && updateRoom(room.id, { name: event.target.value })} />
              {room && <Box>
                <FormControlLabel label="Visitors can go here" control={<Switch checked={!!location} disabled={!canWrite || (!location && map.locations.length >= 200)}
                  onChange={() => location ? deleteLocation(false) : addLocation(newId(), roomCenter(room.points), room)} />} />
                <Typography variant="body2" color="text.secondary">{location ? "Visitors get a route to this room, and you can pick it for sessions." : "Turn this on for panel rooms and stages. Leave it off for storage or staff rooms, which are only drawn on the plan."}</Typography>
              </Box>}
              {location && <>
                <TextField label="Description" multiline minRows={2} value={location.description} onChange={event => updateLocation(location.id, { description: event.target.value })} slotProps={{ htmlInput: { maxLength: 500 } }} />
                <Box component="details">
                  <Box component="summary" sx={{ cursor: "pointer", py: 1.25 }}>Position code</Box>
                  <Typography variant="body2" color="text.secondary" gutterBottom>GPS is weak indoors. Print this code and put it up here: visitors who scan it see where they are. It works once the map is saved.</Typography>
                  <Box ref={code} sx={{ width: 140, p: 1, bgcolor: "#fff" }}>
                    <QRCode value={`${window.location.origin}/events/${eventId}#here-${location.id}`} style={{ width: "100%", height: "auto", display: "block" }} />
                  </Box>
                  <Button startIcon={<Download />} onClick={() => downloadCode(location.name)} sx={button}>Download code</Button>
                </Box>
              </>}
              {room && <Box>
                <Typography variant="subtitle2" component="h3">Entrances</Typography>
                {room.doors.map((door, index) => <Stack key={`${door.x} ${door.y} ${index}`} direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="body2">Entrance {index + 1}</Typography>
                  <Button color="error" aria-label={`Delete entrance ${index + 1}`} disabled={!canWrite} onClick={() => updateRoom(room.id, { doors: room.doors.filter((_, at) => at !== index) })} sx={button}>Delete</Button>
                </Stack>)}
                {!room.doors.length && <Typography variant="body2" color="text.secondary">None yet. Navigation between sessions needs at least one.</Typography>}
                <Button startIcon={<SensorDoor />} disabled={!canWrite} onClick={() => choose("door")} sx={button}>Add entrance</Button>
              </Box>}
              {room && canWrite && <Typography variant="body2" color="text.secondary">Drag the room to move it. Drag a round handle to change its shape.</Typography>}
              <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={() => deleteLocation(true)} sx={button}>{room ? "Delete room" : "Delete location"}</Button>
            </Panel>}
            {connector && <Panel title={connector.kind === "stairs" ? "Stairs" : "Elevator"} onClose={() => setSelectedId(null)}>
                <TextField label="Name" value={connector.name} onChange={event => updateConnector(connector.id, { name: event.target.value })} slotProps={{ htmlInput: { maxLength: 40 } }}
                  helperText={`Visitors read: Take ${connectorPhrase(connector.name) || "…"} up to ${floor.name}`} />
                <Box role="group" aria-label="Stops at">
                  <Typography variant="subtitle2" component="h3">Stops at</Typography>
                  {map.floors.map(({ id, name }) => {
                    const stop = connector.stops.find(item => item.floorId === id);
                    return <FormControlLabel key={id} sx={{ display: "flex" }} label={name} control={<Checkbox checked={!!stop} disabled={!canWrite || (!!stop && connector.stops.length === 1)} onChange={() => updateConnector(connector.id, {
                      stops: stop ? connector.stops.filter(item => item !== stop) : [...connector.stops, { ...connector.stops[0], floorId: id }],
                    })} />} />;
                  })}
                </Box>
                <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={() => onChange(old => ({ ...old, connectors: old.connectors.filter(({ id }) => id !== connector.id) }))}>
                  Delete {connector.kind}
                </Button>
            </Panel>}
            {path && <Panel title="Walkway" onClose={() => setSelectedId(null)}>
              <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={() => onChange(old => ({ ...old, paths: old.paths.filter(({ id }) => id !== path.id) }))} sx={button}>Delete walkway</Button>
            </Panel>}
            {gpsSpot && <Panel key={gpsSpot.id} title="GPS point" onClose={() => setSelectedId(null)}>
              <GpsPointPanel value={gpsPoint ?? null} onChange={value => updateGpsPoint(gpsSpot, value)} rotation={map.gps?.rotation ?? null}
                onRotation={gpsPoint && gpsPoints.length === 1 ? rotation => onChange(old => old.gps ? { ...old, gps: { ...old.gps, rotation } } : old) : undefined} />
              <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={() => {
                if (gpsPoint) onChange(old => ({ ...old, gps: keepGpsPoints(old, ({ id }) => id !== gpsPoint.id) }));
                setSelectedId(null);
              }} sx={button}>Delete GPS point</Button>
            </Panel>}
            <GpsStatus gps={gps} />
            {!room && !location && !connector && !path && !gpsSpot && <Panel title="Whole floor">
                <TextField fullWidth label="Floor name" value={floor.name} onChange={event => updateFloor({ name: event.target.value })} slotProps={{ htmlInput: { maxLength: 40 } }} />
                <Button component="label" variant="outlined" disabled={!canWrite || busy} sx={button}>
                  {floor.url ? "Replace plan image" : "Upload plan image"}
                  <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) uploadPlan(file);
                  }} />
                </Button>
                <TextField fullWidth type="number" label="Width in meters" value={floor.widthMeters || ""} onChange={event => updateFloor({ widthMeters: Number(event.target.value) })}
                  error={floor.widthMeters < 1 || floor.widthMeters > 5000} helperText="Real width of what the plan shows. Distances and walking times depend on it." />
                {!floor.url && <TextField fullWidth type="number" label="Depth in meters" value={Math.round(floor.widthMeters * floor.aspect) || ""}
                  onChange={event => updateFloor({ aspect: Math.min(20, Math.max(0.05, Number(event.target.value) / (floor.widthMeters || 1))) })} />}
                {map.floors.length > 1 && <Stack direction="row" flexWrap="wrap" gap={1}>
                  <Button disabled={!canWrite || floorIndex === map.floors.length - 1} onClick={() => moveFloor(1)} sx={button}>Move up</Button>
                  <Button disabled={!canWrite || floorIndex === 0} onClick={() => moveFloor(-1)} sx={button}>Move down</Button>
                  <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={deleteFloor} sx={button}>Delete floor</Button>
                </Stack>}
            </Panel>}
            <List disablePadding aria-label="Rooms and locations">
              {map.locations.filter(item => item.floorId === floor.id).map(({ id, name }) => <ListItemButton key={id} selected={id === location?.id} onClick={() => { choose(null); setSelectedId(id); }}>
                <ListItemText primary={name} />
              </ListItemButton>)}
              {map.rooms.filter(item => item.floorId === floor.id && !item.locationId).map(({ id, name }) => <ListItemButton key={id} selected={id === selectedId} onClick={() => { choose(null); setSelectedId(id); }}>
                <ListItemText primary={name || "Unnamed room"} secondary="Not a destination" />
              </ListItemButton>)}
            </List>
          </Stack>
        </Box>
      </Grid>
    </Grid>
  </Stack>;
}
