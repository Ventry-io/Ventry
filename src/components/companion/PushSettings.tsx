"use client";
import { Alert, Button, Stack, Typography } from "@mui/material";
import type { PushState } from "@/lib/companion/device";
import { usePush } from "./usePush";

const TEXT: Record<PushState, string> = {
  unsupported: "This browser has no push messages. Updates still reach you by email and in the app.",
  "install-first": "On an iPhone or iPad, add the companion to the home screen first. Then turn on push messages there.",
  unavailable: "Push messages are not set up on this site. Updates still reach you by email and in the app.",
  denied: "Your browser blocks notifications from this site. Allow them in the browser settings, then open this page again.",
  off: "Get room changes, organizer messages and reminders for all your events on this device. Session reminders use the clock of this device.",
  on: "This device gets push messages for all your events until you sign out. They can arrive late or not at all, so check the schedule as well.",
};

/** For all events of the account. The browser's question appears only after a click on the button. */
export default function PushSettings() {
  const { state, busy, error, enable, disable } = usePush();
  return <Stack spacing={1.5} component="section" aria-labelledby="push-title">
    <Typography id="push-title" component="h2" variant="h5">Push messages</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {state && <Typography role="status">{TEXT[state]}</Typography>}
    {state === "off" && enable && <Button variant="contained" disabled={busy} onClick={enable} sx={{ minHeight: 48 }}>Turn on push messages</Button>}
    {state === "on" && <Button variant="outlined" disabled={busy} onClick={disable} sx={{ minHeight: 48 }}>Turn off push messages</Button>}
  </Stack>;
}
