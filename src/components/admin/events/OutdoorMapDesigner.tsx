"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Map as MapLibre } from "maplibre-gl";
import { Box, Button, Grid, List, ListItemButton, ListItemText, Paper, Slider, Stack, TextField, Typography } from "@mui/material";
import { AddLocationAlt, Delete, MyLocation } from "@mui/icons-material";
import { geocodeLocation } from "@/lib/events/geocode";
import type { SerializedLocation } from "@/types/event";
import type { OutdoorMap, VenueLocation, VenueMap as VenueMapData, VenuePlan } from "@/types/schemas/event/venue-map";
import type { Point } from "@/lib/events/navigation";
import BoundaryPanel, { boundaryView, type BoundaryState, moveBoundaryCorner, tapBoundary } from "./BoundaryPanel";
import { newId } from "./page-editor/blocks";
import { uploadPlanImage } from "./venue-map-upload";

const VenueMap = dynamic(() => import("@/components/events/map/VenueMap"), { ssr: false });

/** Street map part: the boundary of the venue, open-air areas, other buildings and entrances. */
export default function OutdoorMapDesigner({ eventId, map: venue, onChange, address, canWrite, busy, run }: {
  eventId: number; map: VenueMapData; onChange: (update: (old: VenueMapData) => VenueMapData) => void; address: SerializedLocation | null; canWrite: boolean;
  busy: boolean;
  /** Runs a task with the page's busy state and error message. */
  run: (task: () => Promise<void>) => void;
}) {
  const map = venue.outdoor;
  const setMap = (update: (old: OutdoorMap) => OutdoorMap) => onChange(old => ({ ...old, outdoor: update(old.outdoor) }));
  const [boundary, setBoundary] = useState<BoundaryState>({ tool: null, draft: [], areaId: null, corner: null });
  const changeBoundary = (update: (old: VenueMapData["boundary"]) => VenueMapData["boundary"]) => onChange(old => ({ ...old, boundary: update(old.boundary) }));
  const view = useMemo(() => boundaryView(venue.boundary, boundary, canWrite), [venue.boundary, boundary, canWrite]);
  const pins = useMemo(() => [...venue.outdoor.locations, ...view.pins], [venue.outdoor.locations, view.pins]);
  const tap = (point: Point) => tapBoundary(venue.boundary, boundary, point, setBoundary);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addressCenter, setAddressCenter] = useState<Point | null>(() => venue.boundary?.areas[0].points[0] ?? venue.gps?.points[0] ?? null);
  const canvas = useRef<MapLibre | null>(null);
  const selected = map.locations.find(location => location.id === selectedId);
  const { plan } = map;

  const [startsEmpty] = useState(!map.plan && !map.locations.length && !addressCenter);
  useEffect(() => {
    if (!startsEmpty || !address) return;
    const controller = new AbortController();
    geocodeLocation(address, controller.signal).then(setAddressCenter).catch(error => {
      if (!controller.signal.aborted) console.error("Location geocoding failed:", error);
    });
    return () => controller.abort();
  }, [startsEmpty, address]);

  const updateLocation = (id: string, patch: Partial<VenueLocation>) =>
    setMap(old => ({ ...old, locations: old.locations.map(location => location.id === id ? { ...location, ...patch } : location) }));
  const updatePlan = (patch: Partial<VenuePlan>) => setMap(old => old.plan ? { ...old, plan: { ...old.plan, ...patch } } : old);

  const addLocation = ({ lat, lng }: Point) => {
    const id = newId();
    setMap(old => ({ ...old, locations: [...old.locations, { id, name: `Location ${old.locations.length + 1}`, description: "", lat, lng }] }));
    setSelectedId(id);
  };
  const addAtCenter = () => {
    if (canvas.current) addLocation(canvas.current.getCenter().wrap());
  };
  const addAtPosition = () => run(async () => {
    if (!navigator.geolocation) throw new Error("This browser cannot share your position.");
    const { coords } = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error("Your position is not available. Check the location permission for this site.")), { enableHighAccuracy: true, timeout: 20_000 });
    });
    addLocation({ lat: coords.latitude, lng: coords.longitude });
  });
  const uploadPlan = (file: File) => run(async () => {
    const center = canvas.current?.getCenter().wrap();
    if (!center) return;
    const image = await uploadPlanImage(eventId, file);
    // Replacing the image keeps the placement of the old plan.
    setMap(old => ({ ...old, plan: { lat: center.lat, lng: center.lng, widthMeters: 100, rotation: 0, ...old.plan, ...image } }));
  });

  return <Stack spacing={2}>
    <Typography variant="body2" color="text.secondary">
      Draw the boundary of the venue here. Navigation only works for visitors inside of it. You can also add locations for open-air areas, other buildings and entrances: move the map to a spot, add a location and drag its pin into place. Visitors see them on the street map, without directions.
    </Typography>
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 8 }}>
        <VenueMap plan={map.plan} locations={pins} paths={view.paths} selectedId={boundary.tool ? null : selectedId}
          onSelect={id => {
            const pin = pins.find(item => item.id === id);
            if (boundary.tool && pin) tap(pin);
            else if (view.pins.some(item => item.id === id)) setBoundary({ ...boundary, corner: Number(id.split(":")[1]) });
            else setSelectedId(id);
          }} onMapClick={tap} fallbackCenter={addressCenter} onReady={instance => { canvas.current = instance; }}
          onMoveLocation={canWrite && !boundary.tool ? (id, to) => moveBoundaryCorner(boundary, id, to, changeBoundary) || updateLocation(id, to) : undefined} onMovePlan={canWrite && !boundary.tool ? updatePlan : undefined}
          sx={{ height: { xs: "55svh", md: "70vh" }, borderRadius: 2 }} />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Box component="fieldset" disabled={!canWrite} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          <Stack spacing={2}>
            <BoundaryPanel map={venue} state={boundary} setState={setBoundary} onChange={changeBoundary} canWrite={canWrite} />
            <Stack direction="row" flexWrap="wrap" gap={1}>
              <Button variant="contained" startIcon={<AddLocationAlt />} disabled={!canWrite || busy || map.locations.length >= 200} onClick={addAtCenter} sx={{ minHeight: 44 }}>Add location</Button>
              <Button variant="outlined" startIcon={<MyLocation />} disabled={!canWrite || busy || map.locations.length >= 200} onClick={addAtPosition} sx={{ minHeight: 44 }}>Add at my position</Button>
            </Stack>
            {selected && <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack spacing={2}>
                <TextField label="Name" value={selected.name} onChange={event => updateLocation(selected.id, { name: event.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
                <TextField label="Description" multiline minRows={2} value={selected.description} onChange={event => updateLocation(selected.id, { description: event.target.value })} slotProps={{ htmlInput: { maxLength: 500 } }} />
                <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={() => {
                  if (!window.confirm(`Delete "${selected.name}"? Sessions keep the name as plain text.`)) return;
                  setMap(old => ({ ...old, locations: old.locations.filter(location => location.id !== selected.id) }));
                }}>Delete location</Button>
              </Stack>
            </Paper>}
            <List disablePadding aria-label="Locations">
              {map.locations.map(location => <ListItemButton key={location.id} selected={location.id === selectedId} onClick={() => setSelectedId(location.id)}>
                <ListItemText primary={location.name} />
              </ListItemButton>)}
            </List>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle1" component="h2">Site plan (optional)</Typography>
              <Typography variant="body2" color="text.secondary" gutterBottom>Upload an image of the grounds. It lies on top of the street map. Drag the black handle to move it.</Typography>
              <Button component="label" variant="outlined" disabled={!canWrite || busy}>
                {plan ? "Replace image" : "Upload image"}
                <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) uploadPlan(file);
                }} />
              </Button>
              {plan && <Stack spacing={2} sx={{ mt: 2 }}>
                <TextField type="number" label="Width in meters" value={plan.widthMeters || ""} onChange={event => updatePlan({ widthMeters: Number(event.target.value) })}
                  error={plan.widthMeters < 1 || plan.widthMeters > 5000} helperText="Real width of the area the image shows, 1 to 5000" />
                <Box>
                  <Typography variant="body2" id={`plan-rotation-${eventId}`}>Rotation: {plan.rotation}°</Typography>
                  <Slider aria-labelledby={`plan-rotation-${eventId}`} min={-180} max={180} value={plan.rotation} disabled={!canWrite} onChange={(_, value) => updatePlan({ rotation: value as number })} />
                </Box>
                <Button color="error" startIcon={<Delete />} disabled={!canWrite} onClick={() => setMap(old => ({ ...old, plan: null }))}>Remove site plan</Button>
              </Stack>}
            </Paper>
          </Stack>
        </Box>
      </Grid>
    </Grid>
  </Stack>;
}
