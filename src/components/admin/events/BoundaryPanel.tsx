"use client";
import { Alert, Button, List, ListItemButton, ListItemText, Paper, Stack, Typography } from "@mui/material";
import { Block, Check, Delete, Fence, Undo } from "@mui/icons-material";
import type { MapPath } from "@/components/events/map/VenueMap";
import { gpsState } from "@/lib/events/gps";
import type { Point } from "@/lib/events/navigation";
import { crossesItself, pointAt } from "@/lib/events/presence";
import type { BoundaryArea, VenueBoundary, VenueMap } from "@/types/schemas/event/venue-map";
import { newId } from "./page-editor/blocks";

type Boundary = VenueBoundary | null;
type AreaKind = "areas" | "excluded";
type Change = (update: (old: Boundary) => Boundary) => void;
export type BoundaryState = {
  /** What the next taps on the map draw. */
  tool: AreaKind | null;
  draft: Point[];
  areaId: string | null;
  /** Index of the selected corner of the selected area. */
  corner: number | null;
};

const MAX_AREAS = 20;
const MAX_CORNERS = 100;
const MAX_TOTAL = 400;
const PIN = "boundary:";
const IDLE: BoundaryState = { tool: null, draft: [], areaId: null, corner: null };

const allAreas = (boundary: Boundary) => [...(boundary?.areas ?? []), ...(boundary?.excluded ?? [])];
const cornerCount = (boundary: Boundary) => allAreas(boundary).reduce((sum, { points }) => sum + points.length, 0);

// Every change needs a new confirmation, because the confirmed line decides who may navigate.
const addArea = (boundary: Boundary, kind: AreaKind, area: BoundaryArea): Boundary => {
  const old = boundary ?? { confirmed: false, areas: [], excluded: [] };
  return { ...old, confirmed: false, [kind]: [...old[kind], area] };
};
const changeCorners = (boundary: Boundary, areaId: string | null, update: (points: Point[]) => Point[]): Boundary => {
  const edit = (areas: BoundaryArea[]) => areas.map(area => area.id === areaId ? { ...area, points: update(area.points) } : area);
  return boundary && { confirmed: false, areas: edit(boundary.areas), excluded: edit(boundary.excluded) };
};

/** What the street map shows of the boundary: all outlines, and handles on the corners of the selected area. */
export function boundaryView(boundary: Boundary, { draft, areaId, tool }: BoundaryState, canWrite: boolean) {
  const line = (points: Point[]): MapPath["line"] => points.map(({ lat, lng }) => [lng, lat]);
  const paths: MapPath[] = (["areas", "excluded"] as const).flatMap(kind => (boundary?.[kind] ?? []).map(({ id, points }) => ({
    line: line([...points, points[0]]), active: id === areaId, excluded: kind === "excluded",
  })));
  if (draft.length) paths.push({ line: line(draft), active: true, excluded: tool === "excluded" });
  const selected = canWrite && !tool ? allAreas(boundary).find(({ id }) => id === areaId) : undefined;
  return {
    paths,
    pins: (selected?.points ?? []).map(({ lat, lng }, index) => ({ id: `${PIN}${index}`, name: `Boundary corner ${index + 1}`, kind: "corner" as const, lat, lng })),
  };
}

export function tapBoundary(boundary: Boundary, state: BoundaryState, { lat, lng }: Point, setState: (state: BoundaryState) => void) {
  if (!state.tool || state.draft.length >= MAX_CORNERS || cornerCount(boundary) + state.draft.length >= MAX_TOTAL) return;
  setState({ ...state, draft: [...state.draft, { lat, lng }] });
}

/** Returns false if the pin is not a corner of the boundary. */
export function moveBoundaryCorner({ areaId }: BoundaryState, pinId: string, { lat, lng }: Point, change: Change) {
  if (!pinId.startsWith(PIN)) return false;
  const corner = Number(pinId.slice(PIN.length));
  change(old => changeCorners(old, areaId, points => points.map((point, index) => index === corner ? { lat, lng } : point)));
  return true;
}

/** Outlines that exist already and can be a first draft. An image can show more than the venue, so they are never confirmed on their own. */
function knownOutlines(map: VenueMap): { name: string; points: Point[] }[] {
  const { plan } = map.outdoor;
  const { reference } = gpsState(map);
  const outlines = map.floors.flatMap(floor => reference ? [{
    name: floor.name, points: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => reference.toEarth(floor.id, { x, y })),
  }] : []);
  if (plan) {
    const angle = plan.rotation * Math.PI / 180;
    const [width, depth] = [plan.widthMeters / 2, plan.widthMeters * plan.aspect / 2];
    outlines.unshift({
      name: "Site plan",
      points: [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => {
        const [east, north] = [x * width, y * depth];
        return pointAt(plan, [east * Math.cos(angle) + north * Math.sin(angle), north * Math.cos(angle) - east * Math.sin(angle)]);
      }),
    });
  }
  return outlines;
}

const button = { minHeight: 44 };

/** Draws and confirms the area in which visitors may use navigation. */
export default function BoundaryPanel({ map, state, setState, onChange, canWrite }: {
  map: VenueMap; state: BoundaryState; setState: (state: BoundaryState) => void; onChange: Change; canWrite: boolean;
}) {
  const { boundary } = map;
  const { tool, draft, areaId, corner } = state;
  const selected = allAreas(boundary).find(({ id }) => id === areaId);
  const crosses = allAreas(boundary).some(({ points }) => crossesItself(points));
  const full = cornerCount(boundary) + 4 > MAX_TOTAL;

  const add = (kind: AreaKind, points: Point[]) => {
    const id = newId();
    onChange(old => addArea(old, kind, { id, points }));
    setState({ ...IDLE, areaId: id });
  };
  const remove = () => {
    const last = boundary?.areas.length === 1 && boundary.areas[0].id === areaId;
    if (last && boundary.excluded.length > 0 && !window.confirm("Delete the last area? This also deletes the excluded areas.")) return;
    onChange(old => old && (last ? null : {
      confirmed: false, areas: old.areas.filter(({ id }) => id !== areaId), excluded: old.excluded.filter(({ id }) => id !== areaId),
    }));
    setState(IDLE);
  };
  const names = (kind: AreaKind, label: string) => (boundary?.[kind] ?? []).map(({ id }, index) => ({ id, name: `${label} ${index + 1}` }));

  return <Paper variant="outlined" sx={{ p: 2 }}>
    <Stack spacing={1.5}>
      <Typography variant="subtitle1" component="h2">Venue boundary</Typography>
      <Typography variant="body2" color="text.secondary">
        Draw only the area that belongs to the venue. Leave out car parks next to it. Draw one area per building if there are several, and cut out parts that visitors may not enter.
      </Typography>
      {tool ? <>
        <Typography variant="body2" role="status">Tap the corners on the map in order. {draft.length} {draft.length === 1 ? "corner" : "corners"} so far, at least 3 are needed.</Typography>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button variant="contained" startIcon={<Check />} disabled={draft.length < 3} onClick={() => add(tool, draft)} sx={button}>Finish area</Button>
          <Button startIcon={<Undo />} disabled={!draft.length} onClick={() => setState({ ...state, draft: draft.slice(0, -1) })} sx={button}>Undo corner</Button>
          <Button onClick={() => setState(IDLE)} sx={button}>Cancel</Button>
        </Stack>
      </> : <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button variant="outlined" startIcon={<Fence />} disabled={!canWrite || full || (boundary?.areas.length ?? 0) >= MAX_AREAS} onClick={() => setState({ ...IDLE, tool: "areas" })} sx={button}>Draw area</Button>
        <Button variant="outlined" startIcon={<Block />} disabled={!canWrite || full || !boundary || boundary.excluded.length >= MAX_AREAS} onClick={() => setState({ ...IDLE, tool: "excluded" })} sx={button}>Draw excluded area</Button>
        {!boundary && knownOutlines(map).map(({ name, points }) => <Button key={name} disabled={!canWrite} onClick={() => add("areas", points)} sx={button}>Start with outline: {name}</Button>)}
      </Stack>}
      {boundary && <List disablePadding aria-label="Boundary areas">
        {[...names("areas", "Area"), ...names("excluded", "Excluded area")].map(({ id, name }) => <ListItemButton key={id} selected={id === areaId}
          onClick={() => setState({ ...IDLE, areaId: id === areaId ? null : id })}>
          <ListItemText primary={name} />
        </ListItemButton>)}
      </List>}
      {selected && canWrite && <>
        <Typography variant="body2" color="text.secondary">Drag a round handle to move a corner. Tap it to select it.</Typography>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button color="error" startIcon={<Delete />} disabled={corner === null || corner >= selected.points.length || selected.points.length <= 3} onClick={() => {
            onChange(old => changeCorners(old, areaId, points => points.filter((_, index) => index !== corner)));
            setState({ ...state, corner: null });
          }} sx={button}>{corner === null ? "Delete corner" : `Delete corner ${corner + 1}`}</Button>
          <Button color="error" startIcon={<Delete />} onClick={remove} sx={button}>Delete area</Button>
        </Stack>
      </>}
      {crosses && <Alert severity="warning">A line crosses itself. Move its corners until it no longer does.</Alert>}
      {boundary && (boundary.confirmed
        ? <Alert severity="success">You confirmed this boundary. Any change to it needs a new confirmation.</Alert>
        : <>
          <Alert severity="info">Check that the lines match the real venue. Visitors can only navigate after you confirm the boundary and save the map.</Alert>
          <Button variant="contained" startIcon={<Check />} disabled={!canWrite || crosses || !!tool} onClick={() => onChange(old => old && { ...old, confirmed: true })} sx={button}>Confirm boundary</Button>
        </>)}
    </Stack>
  </Paper>;
}
