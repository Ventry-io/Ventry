"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import CommunitySection from "@/components/events/community/CommunitySection";
import NotificationSettings from "@/components/profile/NotificationSettings";
import { registerWorker } from "@/lib/companion/device";
import { parseHash, type Screen, screenHash, withPending } from "@/lib/companion/view";
import Home from "./Home";
import MapScreen from "./MapScreen";
import Navigation, { TABS, tabsOf } from "./Navigation";
import Notices from "./Notices";
import Onboarding from "./Onboarding";
import Program from "./Program";
import PushSettings from "./PushSettings";
import Ticket from "./Ticket";
import { useCompanion } from "./useCompanion";

const onHash = (change: () => void) => {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
};
const syncTime = (value: string) => {
  const date = new Date(value);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString("en-US", today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" });
};

/** What the tabs show without a registration. */
const EMPTY: Partial<Record<Screen, { title: string; text: string }>> = {
  ticket: { title: "No ticket", text: "Your ticket appears here after you register for an event. It then also opens offline." },
  schedule: { title: "No schedule", text: "The program appears here after you register for an event." },
};
const NO_EVENT = { title: "No upcoming events", text: "The companion shows events that you are registered for, until two days after they end." };

/** All screens are one page with the screen in the hash, so the service worker has to store only one page. */
export default function CompanionApp() {
  const hash = useSyncExternalStore(onHash, () => window.location.hash, () => "");
  const { eventId, screen, session } = parseHash(hash);
  const { status, events, bundle, map, pending, stale, setSaved, refresh } = useCompanion(eventId);
  const [now, setNow] = useState(() => Date.now());
  const hasMap = !!bundle?.event.hasMap;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let active = true;
    // The drawing code of the map loads on demand. Offline it has to be there already.
    const parts = hasMap ? [import("@/components/events/map/VenueMap")] : [];
    void Promise.allSettled(parts).then(() => active ? registerWorker() : undefined).catch(error => console.warn("Offline use is not available:", error));
    return () => { active = false; };
  }, [hasMap]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new screen starts at the top
  useEffect(() => { window.scrollTo?.(0, 0); }, [screen]);

  const frame = (content: React.ReactNode, nav?: React.ReactNode) => <>
    {/* Header (61px) and navigation (66px) fill the rest, so the navigation is at the edge of the screen on short pages too. */}
    <Box sx={{ width: "100%", maxWidth: 720, mx: "auto", px: 2, py: 3, flex: "1 0 auto", minHeight: nav ? "calc(100svh - 127px - env(safe-area-inset-bottom))" : undefined }}>{content}</Box>
    {nav}
  </>;
  if (status === "signed-out") return frame(<Stack spacing={2}>
    <Typography component="h1" variant="h4">Your convention companion</Typography>
    <Typography>Sign in to see your ticket, schedule and venue map. They then stay on this device for offline use until you sign out.</Typography>
    <Button variant="contained" href="/login?callbackUrl=%2Fcompanion" sx={{ minHeight: 48 }}>Sign in</Button>
  </Stack>);
  if (status === "failed") return frame(<Stack spacing={2}>
    <Typography component="h1" variant="h4">Could not load the companion</Typography>
    <Typography>Nothing is stored on this device for this event yet. Connect to the internet and try again.</Typography>
    <Button variant="contained" onClick={refresh} sx={{ minHeight: 48 }}>Try again</Button>
  </Stack>);
  if (status === "loading") return frame(<Box sx={{ display: "grid", placeItems: "center", minHeight: 240 }}><CircularProgress aria-label="Loading the companion" /></Box>);
  const empty = eventId === null ? EMPTY[screen] ?? NO_EVENT : { ...NO_EVENT, title: "No ticket for this event" };
  // Push messages belong to the account and the device, so they need no event.
  if (!bundle && screen === "notifications") return frame(<Stack spacing={4}>
    <Typography component="h1" variant="h4">Notifications</Typography>
    <PushSettings />
    <Box component="section" aria-label="Settings"><NotificationSettings /></Box>
  </Stack>, <Navigation tabs={TABS} eventId={null} screen={screen} />);
  if (!bundle) return frame(<Stack spacing={2}>
    <Typography component="h1" variant="h4">{empty.title}</Typography>
    <Typography>{empty.text}</Typography>
    {events.map(({ id, name }) => <Button key={id} variant="outlined" href={screenHash(id, "home")} sx={{ minHeight: 48 }}>{name}</Button>)}
    <Button href="/" sx={{ minHeight: 48 }}>Browse events</Button>
    {screen === "home" && <>
      <Button href={screenHash(null, "notifications")} sx={{ minHeight: 48 }}>Notifications and settings</Button>
      <Onboarding />
    </>}
  </Stack>, <Navigation tabs={TABS} eventId={null} screen={screen} />);

  const { event } = bundle;
  const saved = withPending(bundle, pending);
  const save = (key: string, value: boolean) => void setSaved(key, value);
  const unsent = Object.keys(pending).length > 0;
  const content = {
    home: <Home bundle={bundle} events={events} saved={saved} onSave={save} now={now} />,
    ticket: <Ticket bundle={bundle} stale={stale} />,
    schedule: <Program key={event.id} bundle={bundle} saved={saved} onSave={save} />,
    // Mounted again once the map is there, so the route to a session starts with it.
    map: <MapScreen key={`${event.id} ${session} ${!!map}`} eventId={event.id} data={map} session={session} stale={stale} />,
    community: event.community && !stale
      ? <CommunitySection key={event.id} eventId={event.id} eventEnded={Date.parse(event.endDate) < now} communityOpenAfterEnd={event.community.openAfterEnd} communityModerated={event.community.moderated} currentUserId={bundle.userId} />
      : <Stack spacing={2}><Typography component="h1" variant="h4">Community</Typography><Typography>{event.community ? "The community needs a connection." : "The community is not enabled for this event."}</Typography></Stack>,
    notifications: <Notices key={event.id} bundle={bundle} onChange={refresh} />,
  }[screen];

  return frame(<Stack spacing={2}>
    {/* Not only color: the text says that the data can be old. */}
    <Box role="status">
      {stale
        ? <Alert severity="warning" action={<Button color="inherit" onClick={refresh}>Try again</Button>}>No connection. You see the state of {syncTime(bundle.syncedAt)}, which can be out of date.{unsent && " Your changes are sent later."}</Alert>
        : <Typography variant="body2" color="text.secondary">Last updated: {syncTime(bundle.syncedAt)}</Typography>}
    </Box>
    {content}
    {/* Never on top of the ticket. */}
    {screen === "home" && <Onboarding />}
  </Stack>, <Navigation tabs={tabsOf(event)} eventId={event.id} screen={screen} />);
}
