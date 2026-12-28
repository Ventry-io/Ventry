"use client";
import { useState } from "react";
import Link from "next/link";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from "@mui/material";
import { declinePush, isPushDeclined } from "@/lib/companion/device";
import InstallHint from "./InstallHint";
import { usePush } from "./usePush";

/**
 * Asks for push messages on the home screen of the companion until the visitor decides. Never on the ticket, which has
 * to be there at once at the door. The install hint waits until this question is gone.
 */
export default function Onboarding() {
  const { state, busy, error, enable } = usePush();
  const [closed, setClosed] = useState(isPushDeclined);
  const [asked, setAsked] = useState(false);
  if (!state && !error) return null;
  const blocked = asked && state === "denied";
  if (closed || !(state === "off" || state === "install-first" || blocked)) return <InstallHint bottom={72} />;

  const close = () => {
    declinePush();
    setClosed(true);
  };
  return <Dialog open onClose={close} fullWidth maxWidth="xs" aria-labelledby="onboarding-title">
    <DialogTitle id="onboarding-title">{blocked ? "Notifications are blocked" : "Don't miss a room change"}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      {blocked
        ? <Typography role="status">Your browser blocks notifications from this site. To get them, allow them in the browser settings.</Typography>
        : <>
          <Typography>Turn on push messages for all your events. This device then tells you when a saved session moves, 15 minutes before it starts, and when an organizer writes to you.</Typography>
          {state === "install-first" && <Typography>On an iPhone or iPad, this works after you add the companion to the home screen.</Typography>}
          <Typography variant="body2" color="text.secondary">You can change this later under &quot;Notifications and settings&quot;.</Typography>
        </>}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack></DialogContent>
    <DialogActions sx={{ px: 3, pb: 2 }}>
      <Button onClick={close} sx={{ minHeight: 48 }}>{blocked ? "Close" : "Not now"}</Button>
      {state === "off" && enable && <Button variant="contained" disabled={busy} onClick={() => { setAsked(true); void enable(); }} sx={{ minHeight: 48 }}>Turn on</Button>}
      {state === "install-first" && <Button variant="contained" component={Link} href="/companion/install" sx={{ minHeight: 48 }}>Show me how</Button>}
    </DialogActions>
  </Dialog>;
}
