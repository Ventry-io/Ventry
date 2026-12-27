"use client";
import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Alert, Box, CircularProgress, List, ListItemButton, ListItemText, Stack, Typography } from "@mui/material";
import { Fullscreen, FullscreenExit, GpsFixed, GpsNotFixed } from "@mui/icons-material";
import { distanceMeters, formatDistance } from "@/lib/events/distance";
import type { MapSession } from "@/lib/events/map-sessions";
import type { OutdoorMap as OutdoorMapData } from "@/types/schemas/event/venue-map";
import MapShell, { RoundButton } from "./MapShell";
import { useLivePosition } from "./useLivePosition";
import type { Follow } from "./VenueMap";

const VenueMap = dynamic(() => import("./VenueMap"), { ssr: false });

/** Street map for everything outside the building. It shows places, but no directions. */
export default function OutdoorMap({ map, sessions, selectedId, onSelect }: {
  map: OutdoorMapData; sessions: MapSession[]; selectedId: string | null; onSelect: (id: string) => void;
}) {
  const top = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [follow, setFollow] = useState<Follow>(null);
  const selected = map.locations.find(location => location.id === selectedId) ?? null;
  const live = useLivePosition();
  const { position } = live;

  const select = (id: string) => {
    setFollow(null);
    onSelect(id);
  };
  const locate = () => {
    if (!live.tracking) {
      if (live.start()) setFollow("position");
    } else if (!follow) setFollow("position");
    else {
      setFollow(null);
      live.stop();
    }
  };

  const buttons = <>
    <RoundButton label={fullscreen ? "Close full screen" : "Full screen"} onClick={() => setFullscreen(!fullscreen)}>{fullscreen ? <FullscreenExit /> : <Fullscreen />}</RoundButton>
    <RoundButton label="My position" pressed={!!follow} onClick={locate}>
      {live.tracking && !position && !live.error ? <CircularProgress size={22} /> : follow ? <GpsFixed /> : <GpsNotFixed />}
    </RoundButton>
  </>;

  const notice = live.error && <Alert severity="warning">{live.error}</Alert>;
  const sheet = selected ? <Stack spacing={1.5} sx={{ p: 2 }}>
    {notice}
    <Box>
      <Typography variant="h6" component="h3" sx={{ overflowWrap: "anywhere" }}>{selected.name}</Typography>
      {position && <Typography variant="body2" sx={{ opacity: 0.8 }}>{formatDistance(distanceMeters(position, selected))} away in a straight line</Typography>}
    </Box>
    {selected.description && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.description}</Typography>}
    {sessions.filter(session => session.locationId === selected.id).map(session => <Typography key={session.key} variant="body2">
      <strong>{session.title}</strong><br />{session.time}
    </Typography>)}
  </Stack> : notice && <Box sx={{ p: 2 }}>{notice}</Box>;

  return <Stack spacing={2} ref={top}>
    <MapShell fullscreen={fullscreen} onLeaveFullscreen={() => setFullscreen(false)} buttons={buttons} sheet={sheet}>
      <VenueMap plan={map.plan} locations={map.locations} selectedId={selectedId} onSelect={select} position={position} getHeading={live.getHeading}
        follow={follow} onFollowEnd={() => setFollow(null)} cooperative={!fullscreen} sx={{ flex: 1 }} />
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
