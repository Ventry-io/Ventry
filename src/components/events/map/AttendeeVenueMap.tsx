"use client";
import { useState } from "react";
import { Stack, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { hasIndoorMap, hasOutdoorMap, type VenueMap } from "@/types/schemas/event/venue-map";
import IndoorMap from "./IndoorMap";
import type { MapSession } from "./MapShell";
import OutdoorMap from "./OutdoorMap";
import type { Here } from "./useIndoorNavigation";

/** The building first; the street map only for what lies outside of it. */
export default function AttendeeVenueMap({ map, sessions, selectedId, onSelect, here, onHere, goTo }: {
  map: VenueMap; sessions: MapSession[]; selectedId: string | null; onSelect: (id: string | null) => void; here: Here | null; onHere: (here: Here) => void;
  /** Key of the session to open a route to right away. */
  goTo?: string | null;
}) {
  const [indoor, outdoor] = [hasIndoorMap(map), hasOutdoorMap(map)];
  const [chosen, setChosen] = useState<"building" | "outside">("building");
  const area = map.outdoor.locations.some(({ id }) => id === selectedId) ? "outside"
    : map.locations.some(({ id }) => id === selectedId) ? "building"
    : indoor && outdoor ? chosen : indoor ? "building" : "outside";
  return <Stack spacing={2}>
    {indoor && outdoor && <ToggleButtonGroup exclusive fullWidth value={area} aria-label="Map area" onChange={(_, value: "building" | "outside" | null) => {
      if (!value) return;
      setChosen(value);
      onSelect(null);
    }}>
      <ToggleButton value="building" sx={{ minHeight: 48, color: "inherit" }}>Building</ToggleButton>
      <ToggleButton value="outside" sx={{ minHeight: 48, color: "inherit" }}>Outside</ToggleButton>
    </ToggleButtonGroup>}
    {area === "building"
      ? <IndoorMap map={map} sessions={sessions} selectedId={selectedId} onSelect={onSelect} here={here} onHere={onHere} goTo={goTo} />
      : <OutdoorMap map={map.outdoor} sessions={sessions} selectedId={selectedId} onSelect={onSelect} />}
  </Stack>;
}
