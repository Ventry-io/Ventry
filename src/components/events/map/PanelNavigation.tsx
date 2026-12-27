"use client";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Alert, Box, Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from "@mui/material";
import { ArrowBack, DirectionsWalk, Fullscreen, FullscreenExit } from "@mui/icons-material";
import { formatDistance } from "@/lib/events/distance";
import { indoorLines, indoorRemaining, localToPosition } from "@/lib/events/indoor";
import type { MapSession } from "@/lib/events/map-sessions";
import { formatDuration, formatGuidance } from "@/lib/events/navigation";
import { findPanelRoute, panelInstruction, panelRouteMessage } from "@/lib/events/panel-route";
import type { VenueMap as VenueMapData } from "@/types/schemas/event/venue-map";
import AccessNotice from "./AccessNotice";
import { useFloorView } from "./floorView";
import MapShell, { RoundButton, StepIcon } from "./MapShell";
import type { VenueAccess } from "./useVenueAccess";

const VenueMap = dynamic(() => import("./VenueMap"), { ssr: false });
const NO_ROUTE = { solid: [], dashed: [] };

/** The way from the door of one session to the door of the next. Both rooms come from the program, never from the position. */
export default function PanelNavigation({ map, sessions, target, access, onClose }: {
  map: VenueMapData; sessions: MapSession[]; target: string; access: VenueAccess; onClose: () => void;
}) {
  const [fromKey, setFromKey] = useState("");
  const [toKey, setToKey] = useState(target);
  const [stepFree, setStepFree] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  /** A floor chosen by hand; otherwise the map shows where the route starts. */
  const [chosenFloor, setChosenFloor] = useState<string | null>(null);
  const { state } = access;

  const checked = state === "inside" || state === "released";
  const result = useMemo(() => checked && fromKey ? findPanelRoute(map, sessions, fromKey, toKey, stepFree) : null, [checked, map, sessions, fromKey, toKey, stepFree]);
  const route = state === "inside" && result?.kind === "route" ? result.route : null;
  const nothingToWatch = state === "inside" && !route;
  const { release } = access;
  useEffect(() => {
    if (nothingToWatch) release();
  });

  const place = map.locations.find(({ id }) => id === sessions.find(({ key }) => key === toKey)?.locationId);
  const floorId = chosenFloor ?? route?.maneuvers[0].floorId ?? place?.floorId;
  const floor = map.floors.find(({ id }) => id === floorId) ?? map.floors[0];
  const floorName = (id: string | undefined) => map.floors.find(item => item.id === id)?.name ?? "";
  const view = useFloorView(map, floor, place?.id ?? null);
  /** Where the route leaves the shown floor. */
  const changes = useMemo(() => route?.maneuvers.flatMap((maneuver, index) => {
    const next = route.maneuvers[index + 1];
    return maneuver.connector && maneuver.floorId === floor.id && next ? [{ maneuver, to: next.floorId }] : [];
  }) ?? [], [route, floor.id]);
  const lines = useMemo(() => route ? { solid: indoorLines(route, 0, 0, floor.id).map(line => line.map(localToPosition)), dashed: [] } : NO_ROUTE, [route, floor.id]);
  const fitLine = useMemo(() => {
    const line = lines.solid.flat();
    return line.length ? line : null;
  }, [lines]);

  const change = (update: () => void) => {
    // An answer about other panels must not turn into a route without a new check.
    if (state === "released") access.stop();
    setChosenFloor(null);
    update();
  };
  const rest = route && indoorRemaining(route, 0, 0);
  const options = (except: string) => sessions.filter(({ key }) => key !== except)
    .map(({ key, title, time }) => <MenuItem key={key} value={key} sx={{ whiteSpace: "normal" }}>{title}, {time}</MenuItem>);

  const sheet = <Stack spacing={1.5} sx={{ p: 2 }}>
    <TextField select fullWidth label="Von welchem Panel kommst du?" value={sessions.some(({ key }) => key === fromKey) ? fromKey : ""} onChange={event => change(() => setFromKey(event.target.value))}>{options(toKey)}</TextField>
    <TextField select fullWidth label="Nächstes Panel" value={sessions.some(({ key }) => key === toKey) ? toKey : ""} helperText={place ? `${place.name}, ${floorName(place.floorId)}` : undefined}
      onChange={event => change(() => setToKey(event.target.value))}>{options(fromKey)}</TextField>
    {map.connectors.some(({ kind }) => kind === "stairs") && <FormControlLabel control={<Switch checked={stepFree} onChange={(_, value) => change(() => setStepFree(value))} />} label="Treppen vermeiden" />}
    <AccessNotice access={access} />
    {result && result.kind !== "route" && <Alert severity="info">{panelRouteMessage(result)}</Alert>}
    {route && rest && <>
      <Typography component="p" sx={{ fontSize: "1.4rem", fontWeight: 700, lineHeight: 1.2 }}>{formatDuration(rest.seconds)}, {formatDistance(rest.meters)}</Typography>
      <Stack component="ol" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Wegbeschreibung">
        {route.maneuvers.map((item, index) => <Stack component="li" direction="row" gap={1.5} alignItems="center" key={`${index}-${item.floorId}`}>
          <StepIcon direction={item.connector === "elevator" ? "elevator" : item.direction} size={24} />
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{item.meters > 5 && `${formatGuidance(item.meters)}: `}{panelInstruction(map, item, route.maneuvers[index + 1], place?.name ?? "")}</Typography>
        </Stack>)}
      </Stack>
      <Button variant="outlined" onClick={access.stop} sx={{ minHeight: 48, borderRadius: 999 }}>Navigation beenden</Button>
    </>}
    {(state === "idle" || state === "released") && <>
      <Button variant="contained" startIcon={<DirectionsWalk />} disabled={!fromKey} onClick={() => { setChosenFloor(null); access.start(); }} sx={{ minHeight: 48, borderRadius: 999 }}>Route anzeigen</Button>
      <Typography variant="caption" sx={{ opacity: 0.8 }}>Dein Browser fragt nach deinem Standort. Er wird nur auf deinem Gerät mit der Grenze der Venue verglichen und nicht gespeichert.</Typography>
    </>}
  </Stack>;

  return <Stack spacing={2} lang="de">
    <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
      <Button startIcon={<ArrowBack />} onClick={onClose} sx={{ minHeight: 44, color: "inherit !important" }}>Zum Plan</Button>
      <Typography variant="h6" component="h3">Weg zum nächsten Panel</Typography>
    </Stack>
    <MapShell fullscreen={fullscreen} onLeaveFullscreen={() => setFullscreen(false)} sheet={sheet}
      buttons={<RoundButton label={fullscreen ? "Vollbild schließen" : "Vollbild"} onClick={() => setFullscreen(!fullscreen)}>{fullscreen ? <FullscreenExit /> : <Fullscreen />}</RoundButton>}>
      <VenueMap indoor viewKey={floor.id} plan={view.plan} locations={view.pins} rooms={view.rooms} paths={view.paths} selectedId={place?.id ?? null} onSelect={() => {}}
        route={lines} fitLine={fitLine} cooperative={!fullscreen} sx={{ flex: 1 }} />
      {map.floors.length > 1 && <Stack role="group" aria-label="Etagen" sx={{ position: "absolute", zIndex: 3, left: 10, bottom: 16, maxHeight: "50%", maxWidth: 150, overflowY: "auto", borderRadius: 2, bgcolor: "#fff", boxShadow: 3 }}>
        {[...map.floors].reverse().map(({ id, name }) => <Button key={id} aria-pressed={id === floor.id} onClick={() => setChosenFloor(id)} sx={{
          minHeight: 44, flexShrink: 0, borderRadius: 0, px: 1.5, justifyContent: "flex-start", textAlign: "left", textTransform: "none", overflowWrap: "anywhere",
          bgcolor: id === floor.id ? "#1a56c4" : "#fff", color: `${id === floor.id ? "#fff" : "#222"} !important`, "&:hover": { bgcolor: id === floor.id ? "#1a56c4" : "#eee" },
        }}>{name}</Button>)}
      </Stack>}
      {changes.length > 0 && <Box sx={{ position: "absolute", zIndex: 3, top: 10, left: 10, right: 60 }}>
        {changes.map(({ maneuver, to }) => <Button key={to} variant="contained" onClick={() => setChosenFloor(to)} startIcon={<StepIcon direction={maneuver.connector === "elevator" ? "elevator" : maneuver.direction} size={24} />}
          sx={{ minHeight: 44, textTransform: "none", overflowWrap: "anywhere" }}>{maneuver.connector === "elevator" ? "Aufzug" : "Treppe"} zu {floorName(to)}</Button>)}
      </Box>}
    </MapShell>
  </Stack>;
}
