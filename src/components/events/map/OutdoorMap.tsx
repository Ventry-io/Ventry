"use client";
import { useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Alert, Box, Button, CircularProgress, List, ListItemButton, ListItemText, Stack, Typography } from "@mui/material";
import { Close, DirectionsWalk, Fullscreen, FullscreenExit, GpsFixed, GpsNotFixed, Navigation, VolumeOff, VolumeUp } from "@mui/icons-material";
import { distanceMeters, formatDistance } from "@/lib/events/distance";
import { formatDuration, formatGuidance, nextStep, remaining, routeAhead } from "@/lib/events/navigation";
import type { OutdoorMap as OutdoorMapData } from "@/types/schemas/event/venue-map";
import MapShell, { MapBanner, RoundButton, StepIcon, type MapSession } from "./MapShell";
import { useLiveNavigation } from "./useLiveNavigation";
import type { Follow } from "./VenueMap";

const VenueMap = dynamic(() => import("./VenueMap"), { ssr: false });

const arrivalFormatter = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" });

/** Street map with GPS, for everything outside the building. */
export default function OutdoorMap({ map, sessions, selectedId, onSelect }: {
  map: OutdoorMapData; sessions: MapSession[]; selectedId: string | null; onSelect: (id: string) => void;
}) {
  const top = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [follow, setFollow] = useState<Follow>(null);
  const selected = map.locations.find(location => location.id === selectedId) ?? null;
  const live = useLiveNavigation(selected);
  const { position, phase, route, progress, arrived } = live;
  const navigating = phase === "navigating";

  const lines = useMemo(() => {
    if (!route) return null;
    const { solid, dashed } = routeAhead(route, progress?.along ?? 0);
    return { solid: [solid], dashed };
  }, [route, progress]);
  // On the route, the dot sticks to the path like in other navigation apps; GPS noise would make it wobble.
  const shownPosition = useMemo(() => navigating && !arrived && position && progress && progress.offRoute < Math.min(25, Math.max(12, position.accuracy))
    ? { ...position, ...progress.snapped } : position, [navigating, arrived, position, progress]);
  const rest = route ? remaining(route, progress?.along ?? 0) : null;
  const step = route && progress ? nextStep(route, progress.along) : null;

  const select = (id: string) => {
    if (navigating) return;
    if (id !== selectedId) live.endRoute();
    setFollow(null);
    onSelect(id);
  };
  const locate = () => {
    if (!live.tracking) {
      if (live.startTracking()) setFollow("position");
    } else if (!follow) setFollow(navigating ? "heading" : "position");
    else if (!navigating) {
      setFollow(null);
      live.stopTracking();
    }
  };
  const showRoute = () => {
    if (!selected) return;
    setFollow(null);
    setFullscreen(true);
    live.showRoute(selected);
  };
  const endRoute = () => {
    live.endRoute();
    setFollow(null);
  };
  const leaveFullscreen = () => {
    if (phase !== "off") endRoute();
    setFullscreen(false);
  };

  const banner = navigating && <MapBanner>
    <StepIcon direction={arrived ? "arrive" : step?.direction ?? "straight"} size={44} />
    <Box sx={{ minWidth: 0 }}>
      {!arrived && step && progress && <Typography component="p" sx={{ fontSize: "1.6rem", fontWeight: 700, lineHeight: 1.1 }}>{formatGuidance(step.at - progress.along)}</Typography>}
      <Typography component="p" sx={{ fontSize: "1.05rem", fontWeight: 500, overflowWrap: "anywhere" }}>
        {arrived ? `You have arrived at ${selected?.name}` : step?.instruction ?? `Follow the dotted line to ${selected?.name}`}
      </Typography>
    </Box>
  </MapBanner>;

  const buttons = <>
    {navigating && <RoundButton label="Voice guidance" pressed={live.voice} onClick={live.toggleVoice}>{live.voice ? <VolumeUp /> : <VolumeOff />}</RoundButton>}
    {phase === "off" && <RoundButton label={fullscreen ? "Close full screen" : "Full screen"} onClick={() => fullscreen ? leaveFullscreen() : setFullscreen(true)}>{fullscreen ? <FullscreenExit /> : <Fullscreen />}</RoundButton>}
    <RoundButton label={navigating ? "Center on my position" : "My position"} pressed={!!follow} onClick={locate}>
      {live.tracking && !position && !live.error ? <CircularProgress size={22} /> : follow ? <GpsFixed /> : <GpsNotFixed />}
    </RoundButton>
  </>;

  const summary = rest && <Box sx={{ minWidth: 0 }}>
    <Typography component="p" sx={{ fontSize: "1.4rem", fontWeight: 700, lineHeight: 1.2 }}>{formatDuration(rest.seconds)}</Typography>
    <Typography variant="body2" sx={{ opacity: 0.8 }}>
      {formatDistance(rest.meters)}{navigating && position && `, arrival ${arrivalFormatter.format(position.time + rest.seconds * 1000)}`}
    </Typography>
  </Box>;

  const notices = <>
    {live.error && <Alert severity="warning">{live.error}</Alert>}
    {live.routeFailed && !arrived && <Alert severity="info">The route could not be updated. {route?.steps.length ? "You see the last known one." : "The dotted line shows the direction."}</Alert>}
  </>;

  const sheet = selected ? <Stack spacing={1.5} sx={{ p: 2 }}>
    {notices}
    {navigating ? <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2}>
      {arrived ? <Typography variant="h6" component="h3" sx={{ overflowWrap: "anywhere" }}>{selected.name}</Typography> : summary}
      <Button variant="contained" onClick={endRoute} startIcon={<Close />} sx={{ minHeight: 48, borderRadius: 999, flexShrink: 0 }}>{arrived ? "Done" : "End"}</Button>
    </Stack> : <>
      <Box>
        <Typography variant="h6" component="h3" sx={{ overflowWrap: "anywhere" }}>{selected.name}</Typography>
        {position && phase === "off" && <Typography variant="body2" sx={{ opacity: 0.8 }}>{formatDistance(distanceMeters(position, selected))} away in a straight line</Typography>}
      </Box>
      {phase === "preview" ? <>
        {summary ?? (!live.error && <Stack direction="row" alignItems="center" gap={1.5} role="status"><CircularProgress size={22} /><Typography>{position ? "Finding a route…" : "Finding your position…"}</Typography></Stack>)}
        {route && route.steps.length === 0 && !live.routeFailed && <Typography variant="body2">No mapped path leads closer. The dotted line shows the direction.</Typography>}
        <Stack direction="row" gap={1}>
          <Button variant="contained" startIcon={<Navigation />} disabled={!route} onClick={() => { live.startNavigation(); setFollow("heading"); }} sx={{ minHeight: 48, borderRadius: 999, flex: 1 }}>Start</Button>
          <Button onClick={endRoute} sx={{ minHeight: 48, borderRadius: 999, color: "inherit !important" }}>Cancel</Button>
        </Stack>
      </> : <>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button variant="contained" startIcon={<DirectionsWalk />} onClick={showRoute} sx={{ minHeight: 48, borderRadius: 999, flex: { xs: 1, sm: "none" }, px: 4 }}>Route</Button>
          <Button target="_blank" rel="noopener noreferrer" sx={{ minHeight: 48, color: "inherit !important" }}
            href={`https://www.google.com/maps/dir/?api=1&destination=${selected.lat},${selected.lng}&travelmode=walking`}>
            Open in Google Maps
          </Button>
        </Stack>
        <Typography variant="caption" sx={{ opacity: 0.8 }}>For a route, your browser sends your position to the OpenStreetMap routing server of FOSSGIS e.V. Ventry does not receive it.</Typography>
        {selected.description && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.description}</Typography>}
        {sessions.filter(session => session.locationId === selected.id).map(session => <Typography key={session.key} variant="body2">
          <strong>{session.title}</strong><br />{session.time}
        </Typography>)}
      </>}
    </>}
  </Stack> : live.error && <Box sx={{ p: 2 }}>{notices}</Box>;

  return <Stack spacing={2} ref={top}>
    <MapShell fullscreen={fullscreen} onLeaveFullscreen={leaveFullscreen} buttons={buttons} sheet={sheet}>
        <VenueMap plan={map.plan} locations={map.locations} selectedId={selectedId} onSelect={select} position={shownPosition} getHeading={live.getHeading}
          fallbackHeading={navigating ? progress?.bearing : null} follow={follow} onFollowEnd={() => setFollow(null)}
          route={lines} fitLine={phase === "preview" ? route?.line : null} cooperative={!fullscreen}
          sx={{ flex: 1, ...(navigating && { "& .maplibregl-ctrl-top-right": { display: "none" } }) }} />
        {banner}
    </MapShell>
    {map.locations.length > 0 && <List aria-label="Locations" disablePadding>
      {map.locations.map(location => <ListItemButton key={location.id} selected={location.id === selectedId} onClick={() => {
        select(location.id);
        top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      }}>
        <ListItemText primary={location.name} secondary={position ? formatDistance(distanceMeters(position, location)) : undefined} />
      </ListItemButton>)}
    </List>}
  </Stack>;
}
