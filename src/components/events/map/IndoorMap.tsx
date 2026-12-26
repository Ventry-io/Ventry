// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Alert, Box, Button, CircularProgress, FormControlLabel, List, ListItemButton, ListItemText, ListSubheader, Stack, Switch, TextField, Typography } from "@mui/material";
import { Close, DirectionsWalk, Fullscreen, FullscreenExit, GpsFixed, GpsNotFixed, Navigation, PersonPinCircle, VolumeOff, VolumeUp } from "@mui/icons-material";
import { formatDistance } from "@/lib/events/distance";
import { gpsState, MAX_START_ACCURACY, snapToWalkway } from "@/lib/events/gps";
import { indoorLines, localToPosition, pointToSpot, roomAt, spotToPoint } from "@/lib/events/indoor";
import { formatDuration, formatGuidance, type Point } from "@/lib/events/navigation";
import type { VenueMap as VenueMapData } from "@/types/schemas/event/venue-map";
import { findPosition } from "./device";
import MapShell, { MapBanner, RoundButton, StepIcon, type MapSession } from "./MapShell";
import { mapRooms } from "./rooms";
import { type Here, useIndoorNavigation } from "./useIndoorNavigation";
import type { Follow, MapPin } from "./VenueMap";

const VenueMap = dynamic(() => import("./VenueMap"), { ssr: false });

/** Every session opens the route to its place. */
function SessionList({ label, sessions, onSelect }: { label: string; sessions: MapSession[]; onSelect: (session: MapSession) => void }) {
  return sessions.length > 0 && <List disablePadding aria-label={label}>
    {sessions.map(session => <ListItemButton key={session.key} aria-label={`Route to ${session.title}, ${session.time}`} onClick={() => onSelect(session)} sx={{ gap: 1.5, px: 1 }}>
      <DirectionsWalk />
      <ListItemText primary={session.title} secondary={session.time} slotProps={{ secondary: { sx: { color: "inherit", opacity: 0.8 } } }} sx={{ overflowWrap: "anywhere" }} />
    </ListItemButton>)}
  </List>;
}

/** Floor plans of the building. `here` is where the visitor said they are, or whose position code they scanned. */
export default function IndoorMap({ map, sessions, selectedId, onSelect, here, onHere, goTo }: {
  map: VenueMapData; sessions: MapSession[]; selectedId: string | null; onSelect: (id: string | null) => void; here: Here | null; onHere: (here: Here) => void; goTo?: string | null;
}) {
  const top = useRef<HTMLDivElement>(null);
  const selected = map.locations.find(location => location.id === selectedId) ?? null;
  const [sessionKey, setSessionKey] = useState(goTo ?? null);
  const session = sessions.find(({ key, locationId }) => key === sessionKey && locationId === selectedId) ?? null;
  const startsWithRoute = !!goTo && !!session && !!selected;
  const [fullscreen, setFullscreen] = useState(startsWithRoute);
  const [follow, setFollow] = useState<Follow>(null);
  /** A floor chosen by hand; otherwise the map shows the one that matters. */
  const [chosenFloor, setChosenFloor] = useState<string | null>(null);
  /** Waiting for a tap on the visitor's own spot, in a building with several floors first for the floor. */
  const severalFloors = map.floors.length > 1;
  const [picking, setPicking] = useState<"spot" | "route" | null>(startsWithRoute && !here ? "route" : null);
  const [askingFloor, setAskingFloor] = useState(severalFloors && !!picking);
  const [query, setQuery] = useState("");
  const gps = useMemo(() => gpsState(map).reference, [map]);
  /** While picking: GPS looks for the spot, unless the visitor taps it first. */
  const [locating, setLocating] = useState(!!gps);
  const [gpsProblem, setGpsProblem] = useState<string | null>(null);
  const nav = useIndoorNavigation(map, selected, here, onHere, startsWithRoute && !!here, gps);
  const { phase, route, navigating, arrived, maneuver, position, rest } = nav;

  const floorId = chosenFloor ?? position?.floorId ?? (phase === "preview" ? here?.floorId : null) ?? selected?.floorId ?? here?.floorId
    ?? map.locations[0]?.floorId ?? map.floors[0].id;
  const floor = map.floors.find(({ id }) => id === floorId) ?? map.floors[0];
  const floorName = (id: string) => map.floors.find(item => item.id === id)?.name;
  const hasWalkways = map.paths.some(path => path.floorId === floor.id);

  const plan = useMemo(() => ({ url: floor.url, lat: 0, lng: 0, widthMeters: floor.widthMeters, aspect: floor.aspect, rotation: 0 }), [floor]);
  const pins = useMemo((): MapPin[] => [
    ...map.locations.filter(location => location.floorId === floor.id).map(({ id, name, x, y }) => ({ id, name, ...spotToPoint(floor, { x, y }) })),
    ...map.connectors.flatMap(({ id, name, kind, stops }) => stops.filter(stop => stop.floorId === floor.id).map(stop => ({ id, name, kind, ...spotToPoint(floor, stop) }))),
  ], [map, floor]);
  const rooms = useMemo(() => mapRooms(map.rooms, floor, selectedId), [map, floor, selectedId]);
  // On a plan image the corridors are visible already.
  const paths = useMemo(() => floor.url ? [] : map.paths.filter(path => path.floorId === floor.id)
    .map(path => ({ line: path.points.map(({ x, y }) => { const { lat, lng } = spotToPoint(floor, { x, y }); return [lng, lat] as [number, number]; }) })), [map, floor]);
  const lines = useMemo(() => {
    const ahead = route ? indoorLines(route, nav.done, nav.walked, floor.id).map(line => line.map(localToPosition)) : [];
    return hasWalkways ? { solid: ahead, dashed: [] } : { solid: [], dashed: ahead };
  }, [route, nav.done, nav.walked, floor.id, hasWalkways]);
  const fitLine = useMemo(() => {
    const line = phase === "preview" && route ? indoorLines(route, 0, 0, floor.id).flat().map(localToPosition) : [];
    return line.length ? line : null;
  }, [phase, route, floor.id]);
  const dot = useMemo(() => {
    if (position) {
      const [lng, lat] = localToPosition(position.at);
      return position.floorId === floor.id ? { lat, lng, accuracy: 0, time: 0 } : null;
    }
    return here?.floorId === floor.id ? { ...spotToPoint(floor, here), accuracy: here.accuracy ?? 0, time: 0 } : null;
  }, [position, here, floor]);

  const settle = (spot: Here) => {
    nav.setHere(spot);
    setChosenFloor(null);
    setPicking(null);
    if (picking === "route") nav.preview();
    if (navigating) setFollow("heading");
  };
  const searching = !!picking && !askingFloor && locating;
  const onNoPosition = (problem: string) => {
    setLocating(false);
    setGpsProblem(problem);
  };
  const onPosition = useEffectEvent((fix: Parameters<Parameters<typeof findPosition>[0]>[0]) => {
    const spot = gps?.locate(fix, floor.id);
    const problem = fix.accuracy > MAX_START_ACCURACY ? `GPS is only accurate to about ${formatDistance(fix.accuracy)} here.`
      : !spot || spot.outside > fix.accuracy ? "GPS says you are outside of this building." : null;
    if (problem || !spot) return onNoPosition(problem ?? "");
    settle({ floorId: floor.id, ...snapToWalkway(map, spot), name: `your GPS position, accurate to about ${formatDistance(fix.accuracy)}`, accuracy: fix.accuracy });
  });
  const onGpsFailure = useEffectEvent(onNoPosition);
  useEffect(() => searching ? findPosition(fix => onPosition(fix), problem => onGpsFailure(problem)) : undefined, [searching]);

  const select = (id: string) => {
    const location = map.locations.find(item => item.id === id);
    if (!location || (picking && askingFloor)) return;
    if (picking) return settle(location);
    if (navigating) return;
    if (id !== selectedId) nav.end();
    setFollow(null);
    setChosenFloor(null);
    if (id !== selectedId) setSessionKey(null);
    onSelect(id);
  };
  const tapPlan = (point: Point) => {
    if (picking && askingFloor) return;
    const spot = pointToSpot(floor, point);
    const room = roomAt(map.rooms, floor.id, spot);
    if (picking) settle({ floorId: floor.id, ...spot, name: map.locations.find(({ id }) => id === room?.locationId)?.name || room?.name || `your spot on ${floor.name}` });
    else if (room?.locationId) select(room.locationId);
  };
  const pick = (purpose: "spot" | "route", withGps = false) => {
    setFollow(null);
    setLocating(withGps && !!gps);
    setGpsProblem(null);
    setPicking(purpose);
    // While walking, the floor is known and shown already.
    setAskingFloor(severalFloors && !navigating);
    if (navigating) setChosenFloor(null);
    setFullscreen(true);
  };
  const showRoute = () => {
    // A GPS position gets old, one that the visitor chose is kept.
    if (!here || here.accuracy) return pick("route", true);
    setFollow(null);
    setChosenFloor(null);
    setFullscreen(true);
    nav.preview();
  };
  const goToSession = ({ key, locationId }: MapSession) => {
    setSessionKey(key);
    onSelect(locationId);
    // A session outside of the building opens on the street map, which has its own route button.
    if (map.locations.some(({ id }) => id === locationId)) showRoute();
  };
  const step = (move: () => void) => {
    setChosenFloor(null);
    setFollow("heading");
    move();
  };
  const endRoute = () => {
    nav.end();
    setFollow(null);
    setChosenFloor(null);
    setPicking(null);
  };
  const leaveFullscreen = () => {
    endRoute();
    setFullscreen(false);
  };

  const following = route && maneuver && route.maneuvers[nav.done + 1];
  const left = maneuver ? maneuver.meters - nav.walked : 0;
  const banner = picking ? <MapBanner color="#1a56c4">
    {searching ? <CircularProgress size={32} aria-hidden sx={{ color: "#fff", flexShrink: 0 }} /> : <PersonPinCircle sx={{ fontSize: 40 }} />}
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography component="p" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
        {askingFloor ? "Which floor are you on?" : searching ? "Finding your position. You can also tap your spot on the plan." : `${gpsProblem ? `${gpsProblem} ` : ""}Where are you${severalFloors ? ` on ${floor.name}` : ""}? Tap a place near you, or your spot on the plan.`}
      </Typography>
      {askingFloor && <Stack role="group" aria-label="Your floor" gap={1} sx={{ mt: 1, maxHeight: "40dvh", overflowY: "auto" }}>
        {[...map.floors].reverse().map(({ id, name }) => <Button key={id} onClick={() => { setChosenFloor(id); setAskingFloor(false); }}
          sx={{ minHeight: 44, flexShrink: 0, textTransform: "none", overflowWrap: "anywhere", bgcolor: "#fff", color: "#1a56c4 !important", "&:hover": { bgcolor: "#eee" } }}>{name}</Button>)}
      </Stack>}
    </Box>
    <Button onClick={() => setPicking(null)} sx={{ color: "#fff !important", minHeight: 44 }}>Cancel</Button>
  </MapBanner> : navigating && <MapBanner>
    <StepIcon direction={arrived || !maneuver ? "arrive" : maneuver.connector === "elevator" ? "elevator" : maneuver.direction} size={44} />
    <Box sx={{ minWidth: 0 }}>
      {left > 5 && <Typography component="p" sx={{ fontSize: "1.6rem", fontWeight: 700, lineHeight: 1.1 }}>{formatGuidance(left)}</Typography>}
      <Typography component="p" sx={{ fontSize: "1.05rem", fontWeight: 500, overflowWrap: "anywhere" }}>{maneuver?.instruction ?? `You have arrived at ${selected?.name}${session ? ` for ${session.title}` : ""}`}</Typography>
      {following && <Typography component="p" variant="body2" sx={{ opacity: 0.85 }}>Then: {following.instruction}</Typography>}
    </Box>
  </MapBanner>;

  const buttons = <>
    {navigating && <RoundButton label="Voice guidance" pressed={nav.voice} onClick={nav.toggleVoice}>{nav.voice ? <VolumeUp /> : <VolumeOff />}</RoundButton>}
    {phase === "off" && <RoundButton label={fullscreen ? "Close full screen" : "Full screen"} onClick={() => fullscreen ? leaveFullscreen() : setFullscreen(true)}>{fullscreen ? <FullscreenExit /> : <Fullscreen />}</RoundButton>}
    {navigating && <RoundButton label="Center on my position" pressed={!!follow} onClick={() => { setChosenFloor(null); setFollow("heading"); }}>{follow ? <GpsFixed /> : <GpsNotFixed />}</RoundButton>}
    {phase === "off" && !picking && <RoundButton label="Set my position" onClick={() => pick("spot", true)}><PersonPinCircle /></RoundButton>}
  </>;

  const floors = severalFloors && !(picking && askingFloor) && <Stack role="group" aria-label="Floors" sx={{ position: "absolute", zIndex: 3, left: 10, ...(phase === "preview" && !picking ? { top: 10 } : { bottom: 16 }), maxHeight: "50%", maxWidth: 150, overflowY: "auto", borderRadius: 2, bgcolor: "#fff", boxShadow: 3 }}>
    {[...map.floors].reverse().map(({ id, name }) => <Button key={id} aria-pressed={id === floor.id} onClick={() => { setFollow(null); setChosenFloor(id); }} sx={{
      minHeight: 44, flexShrink: 0, borderRadius: 0, px: 1.5, justifyContent: "flex-start", textAlign: "left", textTransform: "none", overflowWrap: "anywhere",
      bgcolor: id === floor.id ? "#1a56c4" : "#fff", color: `${id === floor.id ? "#fff" : "#222"} !important`, "&:hover": { bgcolor: id === floor.id ? "#1a56c4" : "#eee" },
    }}>{name}</Button>)}
  </Stack>;

  const summary = rest && <Box sx={{ minWidth: 0 }}>
    <Typography component="p" sx={{ fontSize: "1.4rem", fontWeight: 700, lineHeight: 1.2 }}>{formatDuration(rest.seconds)}</Typography>
    <Typography variant="body2" sx={{ opacity: 0.8 }}>{formatDistance(rest.meters)}</Typography>
  </Box>;
  const pill = { minHeight: 48, borderRadius: 999 };
  const plain = { ...pill, color: "inherit !important" };

  const navigationSheet = arrived ? <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2}>
    <Typography variant="h6" component="h3" sx={{ overflowWrap: "anywhere" }}>{selected?.name}</Typography>
    <Button variant="contained" onClick={endRoute} sx={{ ...pill, flexShrink: 0 }}>Done</Button>
  </Stack> : <>
    <Stack direction="row" gap={1}>
      {nav.done > 0 && <Button onClick={() => step(nav.back)} sx={plain}>Back</Button>}
      <Button variant="contained" onClick={() => step(nav.next)} sx={{ ...pill, flex: 1, fontSize: "1.05rem" }}>
        {maneuver?.direction === "arrive" ? "I'm there" : maneuver?.connector ? `I'm on ${floorName(route?.maneuvers[nav.done + 1]?.floorId ?? "")}` : "Done, next step"}
      </Button>
    </Stack>
    <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
      {summary}
      <Stack direction="row">
        <Button onClick={() => pick("spot")} sx={plain}>I&apos;m somewhere else</Button>
        <Button onClick={endRoute} startIcon={<Close />} sx={plain}>End</Button>
      </Stack>
    </Stack>
    <Typography variant="caption" sx={{ opacity: 0.8 }}>{gps ? "The dot uses GPS and counted steps, so it is only an estimate. Tap the button when a step is done." : "The dot moves by counted steps, so it is only an estimate. Tap the button after every turn."}</Typography>
  </>;

  const previewSheet = <>
    <Typography variant="body2">From {here?.name} <Button size="small" onClick={() => pick("route")} sx={{ minHeight: 44, color: "inherit !important", textDecoration: "underline" }}>Change</Button></Typography>
    {summary}
    {!route && <Alert severity="info">{nav.stepFree ? "There is no route without stairs on this map." : "The map has no walkway between these two places."} Please ask the event staff.</Alert>}
    {map.connectors.some(({ kind }) => kind === "stairs") && <FormControlLabel control={<Switch checked={nav.stepFree} onChange={(_, checked) => nav.setStepFree(checked)} />} label="Avoid stairs" />}
    <Stack direction="row" gap={1}>
      <Button variant="contained" startIcon={<Navigation />} disabled={!route} onClick={() => step(nav.start)} sx={{ ...pill, flex: 1 }}>Start</Button>
      <Button onClick={endRoute} sx={plain}>Cancel</Button>
    </Stack>
    {route && <Stack component="ol" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Directions">
      {route.maneuvers.map((item, index) => <Stack component="li" direction="row" gap={1.5} alignItems="center" key={`${index}-${item.instruction}`}>
        <StepIcon direction={item.connector === "elevator" ? "elevator" : item.direction} size={24} />
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{item.meters > 5 && `${formatGuidance(item.meters)}: `}{item.instruction}</Typography>
      </Stack>)}
    </Stack>}
  </>;

  const placeSheet = selected && <>
    <Stack direction="row" gap={1}>
      <Button variant="contained" startIcon={<DirectionsWalk />} onClick={showRoute} sx={{ ...pill, flex: { xs: 1, sm: "none" }, px: 4 }}>Route</Button>
      <Button startIcon={<PersonPinCircle />} onClick={() => nav.setHere(selected)} sx={plain}>I&apos;m here</Button>
    </Stack>
    {selected.description && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.description}</Typography>}
    <SessionList label={`Sessions in ${selected.name}`} sessions={sessions.filter(({ locationId }) => locationId === selected.id)} onSelect={goToSession} />
  </>;

  const sheet = picking ? null : selected ? <Stack spacing={1.5} sx={{ p: 2 }}>
    {!navigating && <Box>
      <Typography variant="h6" component="h3" sx={{ overflowWrap: "anywhere" }}>{session && phase === "preview" ? session.title : selected.name}</Typography>
      <Typography variant="body2" sx={{ opacity: 0.8, overflowWrap: "anywhere" }}>
        {session && phase === "preview" ? `${session.time}, ${selected.name}, ${floorName(selected.floorId)}` : floorName(selected.floorId)}
      </Typography>
    </Box>}
    {navigating ? navigationSheet : phase === "preview" ? previewSheet : placeSheet}
  </Stack> : here && <Typography role="status" sx={{ p: 2, overflowWrap: "anywhere" }}>You are here: <strong>{here.name}</strong>. Choose a session or a place to get a route.</Typography>;

  const search = query.trim().toLowerCase();
  const found = map.locations.filter(location => location.name.toLowerCase().includes(search));
  const places = [...map.locations, ...map.outdoor.locations];
  const foundSessions = search ? sessions.filter(({ title, locationId }) => title.toLowerCase().includes(search) && places.some(({ id }) => id === locationId)) : [];
  return <Stack spacing={2} ref={top}>
    <MapShell fullscreen={fullscreen} onLeaveFullscreen={leaveFullscreen} buttons={buttons} sheet={sheet}>
      <VenueMap indoor viewKey={floor.id} plan={plan} locations={pins} rooms={rooms} paths={paths} selectedId={selectedId} onSelect={select} position={dot}
        onMapClick={tapPlan}
        fallbackHeading={position?.bearing} follow={follow} onFollowEnd={() => setFollow(null)} route={lines} fitLine={fitLine} cooperative={!fullscreen}
        sx={{ flex: 1, ...((navigating || picking) && { "& .maplibregl-ctrl-top-right": { display: "none" } }) }} />
      {floors}
      {banner}
    </MapShell>
    {(map.locations.length > 8 || sessions.length > 0) && <TextField type="search" label={sessions.length ? "Find a session or a place" : "Find a place"} value={query} onChange={event => setQuery(event.target.value)} />}
    <Box>
      <SessionList label="Sessions" sessions={foundSessions} onSelect={goToSession} />
      {[...map.floors].map(({ id, name }) => {
        const places = found.filter(location => location.floorId === id);
        return places.length > 0 && <List key={id} disablePadding subheader={<ListSubheader component="h3" disableSticky sx={{ bgcolor: "transparent", color: "inherit", m: 0 }}>{name}</ListSubheader>}>
          {places.map(location => <ListItemButton key={location.id} selected={location.id === selectedId} onClick={() => {
            select(location.id);
            top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
          }}>
            <ListItemText primary={location.name} />
          </ListItemButton>)}
        </List>;
      })}
      {search && !found.length && !foundSessions.length && <Typography>Nothing found.</Typography>}
    </Box>
  </Stack>;
}
