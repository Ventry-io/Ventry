"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Map as MapLibre } from "maplibre-gl";
import { Box, Button, Grid, List, ListItemButton, ListItemText, Paper, Slider, Stack, TextField, Typography } from "@mui/material";
import { AddLocationAlt, Delete, MyLocation } from "@mui/icons-material";
import { geocodeLocation } from "@/lib/events/geocode";
import type { SerializedLocation } from "@/types/event";
import type { OutdoorMap, VenueLocation, VenuePlan } from "@/types/schemas/event/venue-map";
import type { Point } from "@/lib/events/navigation";
import { newId } from "./page-editor/blocks";
import { uploadPlanImage } from "./venue-map-upload";

const VenueMap = dynamic(() => import("@/components/events/map/VenueMap"), { ssr: false });

/** Street map part: open-air areas, other buildings and entrances. */
export default function OutdoorMapDesigner({ eventId, map, onChange: setMap, address, canWrite, busy, run }: {
  eventId: number; map: OutdoorMap; onChange: (update: (old: OutdoorMap) => OutdoorMap) => void; address: SerializedLocation | null; canWrite: boolean;
  busy: boolean;
  /** Runs a task with the page's busy state and error message. */
  run: (task: () => Promise<void>) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addressCenter, setAddressCenter] = useState<Point | null>(null);
  const canvas = useRef<MapLibre | null>(null);
  const selected = map.locations.find(location => location.id === selectedId);
  const { plan } = map;

  const [startsEmpty] = useState(!map.plan && !map.locations.length);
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
      Optional: for open-air areas, other buildings and entrances. Visitors get GPS navigation here. Move the map to a spot and add a location, then drag its pin into place.
    </Typography>
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 8 }}>
        <VenueMap plan={map.plan} locations={map.locations} selectedId={selectedId} onSelect={setSelectedId} fallbackCenter={addressCenter} onReady={instance => { canvas.current = instance; }}
          onMoveLocation={canWrite ? updateLocation : undefined} onMovePlan={canWrite ? updatePlan : undefined}
          sx={{ height: { xs: "55svh", md: "70vh" }, borderRadius: 2 }} />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Box component="fieldset" disabled={!canWrite} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          <Stack spacing={2}>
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
