"use client";
import { useState } from "react";
import { Stack, ToggleButton, ToggleButtonGroup } from "@mui/material";
import type { MapSession } from "@/lib/events/map-sessions";
import { hasIndoorMap, hasOutdoorMap, type VenueMap } from "@/types/schemas/event/venue-map";
import IndoorMap from "./IndoorMap";
import OutdoorMap from "./OutdoorMap";
import PanelNavigation from "./PanelNavigation";
import type { Here } from "./useIndoorNavigation";
import { useVenueAccess } from "./useVenueAccess";

/** The building first; the street map only for what lies outside of it. */
export default function AttendeeVenueMap({ eventId, map: pageMap, sessions: pageSessions, selectedId, onSelect, here, onHere, goTo }: {
  eventId: number; map: VenueMap; sessions: MapSession[]; selectedId: string | null; onSelect: (id: string | null) => void; here: Here | null; onHere: (here: Here) => void;
  /** Key of the session to prepare a route to right away. */
  goTo?: string | null;
}) {
  const { map, sessions, access } = useVenueAccess(eventId, pageMap, pageSessions);
  const [indoor, outdoor] = [hasIndoorMap(map), hasOutdoorMap(map)];
  const [chosen, setChosen] = useState<"building" | "outside">("building");
  const isOutside = (id: string | null | undefined) => map.outdoor.locations.some(location => location.id === id);
  /** The session that the visitor wants to walk to. */
  const [target, setTarget] = useState(() => goTo && !isOutside(sessions.find(({ key }) => key === goTo)?.locationId) ? goTo : null);
  const area = isOutside(selectedId) ? "outside"
    : map.locations.some(({ id }) => id === selectedId) ? "building"
    : indoor && outdoor ? chosen : indoor ? "building" : "outside";

  if (target && map.floors.length > 0) return <PanelNavigation map={map} sessions={sessions} target={target} access={access} onClose={() => { access.stop(); setTarget(null); }} />;
  return <Stack spacing={2}>
    {indoor && outdoor && <ToggleButtonGroup exclusive fullWidth value={area} aria-label="Map area" onChange={(_, value: "building" | "outside" | null) => {
      if (!value) return;
      access.stop();
      setChosen(value);
      onSelect(null);
    }}>
      <ToggleButton value="building" sx={{ minHeight: 48, color: "inherit" }}>Building</ToggleButton>
      <ToggleButton value="outside" sx={{ minHeight: 48, color: "inherit" }}>Outside</ToggleButton>
    </ToggleButtonGroup>}
    {area === "building"
      ? <IndoorMap map={map} sessions={sessions} selectedId={selectedId} onSelect={onSelect} here={here} onHere={onHere} access={access} onSession={({ key, locationId }) => {
        access.stop();
        if (isOutside(locationId)) onSelect(locationId);
        else setTarget(key);
      }} />
      : <OutdoorMap map={map.outdoor} sessions={sessions} selectedId={selectedId} onSelect={onSelect} />}
  </Stack>;
}
