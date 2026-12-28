"use client";
import { useEffect, useState } from "react";
import { Alert, Button, Divider, FormControlLabel, List, ListItem, ListItemText, Stack, Switch, Typography } from "@mui/material";
import NotificationSettings from "@/components/profile/NotificationSettings";
import type { CompanionBundle } from "@/lib/companion/contract";
import { eventIdFromLink } from "@/lib/events/event-link";
import PushSettings from "./PushSettings";

type Notice = { id: string; title: string; body: string | null; link: string | null; createdAt: string };

/** Updates of this event. They are not stored on the device, because they can quote other people. */
export default function Notices({ bundle, onChange }: { bundle: CompanionBundle; onChange: () => void }) {
  const eventId = bundle.event.id;
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [muteFailed, setMuteFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: every refresh of the companion loads the updates again
  useEffect(() => {
    let active = true;
    fetch("/api/notifications?limit=50")
      .then(response => response.ok ? response.json() as Promise<{ notifications: Notice[] }> : Promise.reject(new Error("failed")))
      .then(({ notifications }) => { if (active) { setNotices(notifications.filter(({ link }) => eventIdFromLink(link) === eventId)); setFailed(false); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [eventId, bundle.syncedAt]);

  const mute = async (notificationsMuted: boolean) => {
    setBusy(true);
    const response = await fetch(`/api/user/registrations/${bundle.registration.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notificationsMuted }),
    }).catch(() => null);
    setMuteFailed(!response?.ok);
    setBusy(false);
    if (response?.ok) onChange();
  };

  return <Stack spacing={4}>
    <Stack spacing={1.5} component="section" aria-labelledby="updates-title">
      <Typography id="updates-title" component="h1" variant="h4">Notifications</Typography>
      {failed && <Alert severity="info">Notifications need a connection.</Alert>}
      {notices?.length === 0 && <Typography>No updates for this event yet.</Typography>}
      {!!notices?.length && <List disablePadding>
        {notices.map(({ id, title, body, link, createdAt }) => <ListItem key={id} disableGutters divider alignItems="flex-start"
          secondaryAction={link?.startsWith("/") && !link.startsWith("/companion") ? <Button href={link} aria-label={`Open: ${title}`}>Open</Button> : undefined}>
          <ListItemText primary={title} secondary={[body, new Date(createdAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" · ")}
            sx={{ pr: 6, overflowWrap: "anywhere" }} />
        </ListItem>)}
      </List>}
    </Stack>
    <PushSettings />
    <Stack component="section" aria-label="Settings">
      {muteFailed && <Alert severity="error">Could not change this event. Check your connection.</Alert>}
      <FormControlLabel control={<Switch checked={bundle.registration.muted} disabled={busy} onChange={(_, muted) => mute(muted)} />}
        label="Mute this event. Important notices then appear only in the app." />
      <Divider sx={{ my: 3 }} />
      <NotificationSettings />
    </Stack>
  </Stack>;
}
