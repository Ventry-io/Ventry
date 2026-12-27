// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";

import { useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";
import { Box, Tab, Tabs, Typography } from "@mui/material";
import type { VenueMap } from "@/types/schemas/event/venue-map";
import AttendeeVenueMap from "./map/AttendeeVenueMap";
import type { MapSession } from "@/lib/events/map-sessions";
import type { Here } from "./map/useIndoorNavigation";
import type { PageBlock } from "@/types/schemas/event/page";
import PageBlocks, { type BlockSlots, type SiteContext } from "./site/PageBlocks";

const isMapHash = (id: string) => /^(map|here|go)-/.test(id);

/** Home page content: designed blocks in "Overview", with Schedule, Community and (once designed) Map as fixed tabs. */
export default function EventPageContent({ blocks, ctx, slots, schedule, community, venueMap, sessions = [] }: {
  blocks: PageBlock[]; ctx: SiteContext; slots: BlockSlots; schedule?: ReactNode; community?: ReactNode;
  venueMap?: VenueMap | null; sessions?: MapSession[];
}) {
  const [tab, setTab] = useState(0);
  // Object, not string: the same hash clicked twice must still re-run the scroll effect.
  const [target, setTarget] = useState<{ id: string } | null>(null);
  const [placeId, setPlaceId] = useState<string | null>(null);
  /** Where the visitor is. Kept here, so it survives a look at the schedule. */
  const [here, setHere] = useState<Here | null>(null);
  /** The session to open a route to, from the schedule. */
  const [goTo, setGoTo] = useState<string | null>(null);
  /** Every link starts the map afresh, also the same one twice. */
  const [visit, setVisit] = useState(0);
  const hasMap = !!venueMap;
  const uid = useId();

  /** #map-<place> shows a place, #here-<place> comes from a scanned position code, #go-<session> prepares a route. */
  const openMap = useEffectEvent((id: string) => {
    const [, kind, key] = /^(map|here|go)-(.*)$/.exec(id) ?? [];
    const session = kind === "go" ? sessions.find(item => item.key === key) : undefined;
    const scanned = kind === "here" ? venueMap?.locations.find(location => location.id === key) : undefined;
    if (scanned) setHere(scanned);
    setPlaceId(kind === "map" ? key : session?.locationId ?? null);
    setGoTo(session?.key ?? null);
    setVisit(count => count + 1);
  });

  // Deep links like #post-… (notifications) live in the Community tab, which is display:none until opened.
  useEffect(() => {
    const openTarget = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (hasMap && isMapHash(id)) {
        setTab(3);
        openMap(id);
        setTarget({ id });
        return;
      }
      if (!id.startsWith("post-")) return;
      setTab(2);
      setTarget({ id });
    };
    openTarget();
    window.addEventListener("hashchange", openTarget);
    return () => window.removeEventListener("hashchange", openTarget);
  }, [hasMap]);

  useEffect(() => {
    if (tab === 3 && target && isMapHash(target.id)) document.getElementById(`${uid}-panel-3`)?.scrollIntoView({ block: "start" });
    if (tab !== 2 || !target) return;
    // Deleted comment: fall back to its post. Not rendered yet: CommentList/CommunityPostCard scroll once loaded.
    const el = document.getElementById(target.id) ?? document.getElementById(target.id.split("-comment-")[0]);
    el?.scrollIntoView({ block: "center" });
  }, [tab, target, uid]);

  // Drop the hash, otherwise the schedule link to the same place would not fire hashchange again.
  const clearMapHash = () => {
    if (!isMapHash(window.location.hash.slice(1))) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setTarget(null);
  };
  const selectPlace = (id: string | null) => {
    clearMapHash();
    setPlaceId(id);
  };
  return <Box>
    <Tabs value={tab} onChange={(_, value: number) => { clearMapHash(); setGoTo(null); setTab(value); }} aria-label="Event content" variant="scrollable" scrollButtons="auto">
      {["Overview", "Schedule", "Community", ...(venueMap ? ["Map"] : [])].map((label, index) => <Tab key={label} label={label} id={`${uid}-tab-${index}`} aria-controls={`${uid}-panel-${index}`} />)}
    </Tabs>
    <Box role="tabpanel" id={`${uid}-panel-0`} aria-labelledby={`${uid}-tab-0`} hidden={tab !== 0} tabIndex={0} sx={{ pt: 3 }}>
      <PageBlocks blocks={blocks} ctx={ctx} slots={slots} />
    </Box>
    <Box role="tabpanel" id={`${uid}-panel-1`} aria-labelledby={`${uid}-tab-1`} hidden={tab !== 1} tabIndex={0} sx={{ pt: 3 }}>{schedule || <Typography>No schedule published yet.</Typography>}</Box>
    <Box role="tabpanel" id={`${uid}-panel-2`} aria-labelledby={`${uid}-tab-2`} hidden={tab !== 2} tabIndex={0} sx={{ pt: 3 }}>{community || <Typography>The community is not enabled for this event.</Typography>}</Box>
    {/* Mounted only while open, so visitors load the plans, or contact the tile server for the street map, only when they look at them. */}
    {venueMap && <Box role="tabpanel" id={`${uid}-panel-3`} aria-labelledby={`${uid}-tab-3`} hidden={tab !== 3} tabIndex={0} sx={{ pt: 3 }}>
      {tab === 3 && <AttendeeVenueMap key={visit} eventId={ctx.eventId} map={venueMap} sessions={sessions} selectedId={placeId} onSelect={selectPlace} here={here} onHere={setHere} goTo={goTo} />}
    </Box>}
  </Box>;
}
