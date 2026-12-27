"use client";
import { useState } from "react";
import { Alert, Stack, TextField, Typography } from "@mui/material";
import type { GpsState } from "@/lib/events/gps";

type Coordinates = { lat: number; lng: number };
const parse = (text: string, limit: number) => {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
};

/** What the organizer still has to do before phones can find visitors. */
export function GpsStatus({ gps: { state, planMeters = 0, earthMeters = 0 } }: { gps: GpsState }) {
  const distances = `The GPS points are ${Math.round(earthMeters)} m apart on the earth and ${Math.round(planMeters)} m apart on the plan.`;
  if (state === "none") return null;
  if (state === "direction") return <Alert severity="warning">GPS is not active yet. Add a second GPS point far away from the first one, or enter the direction of the top edge.</Alert>;
  if (state === "close") return <Alert severity="warning">GPS is not active yet. The two GPS points must be at least 10 m apart. Opposite corners of the building work best.</Alert>;
  if (state === "mismatch") return <Alert severity="warning">GPS is not active yet. {distances} Check the coordinates and the width of the floor.</Alert>;
  if (planMeters && Math.abs(planMeters / earthMeters - 1) > 0.15) return <Alert severity="warning">GPS is active, but {distances.replace("The", "the")} Check the coordinates and the width of the floor.</Alert>;
  return <Alert severity="success">GPS is active. After saving, phones find the visitor&apos;s position on this map.</Alert>;
}

/** Coordinates of one spot on the plan. `value` is null until both numbers are valid. */
export default function GpsPointPanel({ value, onChange, rotation, onRotation }: {
  value: Coordinates | null; onChange: (value: Coordinates) => void;
  /** Without a handler, a second GPS point sets the direction. */
  rotation: number | null; onRotation?: (rotation: number | null) => void;
}) {
  const [typed, setTyped] = useState({ lat: value ? String(value.lat) : "", lng: value ? String(value.lng) : "" });
  // After "Undo", the map holds another number than the field.
  const show = (key: "lat" | "lng", limit: number) => {
    const number = parse(typed[key], limit);
    return value && number !== null && number !== value[key] ? String(value[key]) : typed[key];
  };
  const text = { lat: show("lat", 85), lng: show("lng", 180) };
  const type = (patch: Partial<typeof typed>) => {
    // Google Maps copies both numbers at once.
    const pair = /^\s*(-?\d+\.\d+)[,;\s]+(-?\d+\.\d+)\s*$/.exec(patch.lat ?? patch.lng ?? "");
    const next = pair ? { lat: pair[1], lng: pair[2] } : { ...text, ...patch };
    setTyped(next);
    const [lat, lng] = [parse(next.lat, 85), parse(next.lng, 180)];
    if (lat !== null && lng !== null) onChange({ lat, lng });
  };
  const field = (key: "lat" | "lng", label: string, limit: number) => {
    const wrong = !!text[key].trim() && parse(text[key], limit) === null;
    return <TextField label={label} value={text[key]} error={wrong} helperText={wrong ? `Enter a number from -${limit} to ${limit}.` : undefined}
      onChange={event => type({ [key]: event.target.value })} slotProps={{ htmlInput: { autoComplete: "off", maxLength: 60 } }} />;
  };
  return <Stack spacing={2}>
    <Typography variant="body2" color="text.secondary">
      Enter the coordinates of exactly this spot. In Google Maps, right-click the spot and click the numbers to copy them, then paste both into one field. Corners of the building are easy to find on the satellite image.
    </Typography>
    {field("lat", "Latitude", 85)}
    {field("lng", "Longitude", 180)}
    {onRotation && <TextField type="number" label="Direction of the top edge in degrees" value={rotation ?? ""}
      onChange={event => onRotation(event.target.value === "" ? null : Math.min(360, Math.max(0, Number(event.target.value))))}
      slotProps={{ htmlInput: { min: 0, max: 360 }, inputLabel: { shrink: true } }}
      helperText="Where the top of the plan points: 0 is north, 90 east, 180 south, 270 west. Not needed if you add a second GPS point." />}
  </Stack>;
}
