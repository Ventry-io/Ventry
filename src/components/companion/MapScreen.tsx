"use client";
import { useState } from "react";
import { Alert, Stack, Typography } from "@mui/material";
import AttendeeVenueMap from "@/components/events/map/AttendeeVenueMap";
import type { Here } from "@/components/events/map/useIndoorNavigation";
import type { CompanionMap } from "@/lib/companion/contract";
import { hasOutdoorMap } from "@/types/schemas/event/venue-map";

export default function MapScreen({ eventId, data, session, stale }: { eventId: number; data: CompanionMap | null; session: string | null; stale: boolean }) {
  const [placeId, setPlaceId] = useState(() => data?.sessions.find(({ key }) => key === session)?.locationId ?? null);
  const [here, setHere] = useState<Here | null>(null);
  return <Stack spacing={2}>
    <Typography component="h1" variant="h4">Venue map</Typography>
    {stale && data && hasOutdoorMap(data.map) && <Alert severity="info">Offline, the street map can be empty. The plans of the building work.</Alert>}
    {data
      ? <AttendeeVenueMap eventId={eventId} map={data.map} sessions={data.sessions} selectedId={placeId} onSelect={setPlaceId} here={here} onHere={setHere} goTo={session} />
      : <Typography>{stale ? "The map was not loaded on this device yet. It needs a connection once." : "Loading the map."}</Typography>}
  </Stack>;
}
