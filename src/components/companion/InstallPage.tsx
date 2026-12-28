"use client";
import { useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { CalendarMonth, ConfirmationNumber, Map as MapIcon, Notifications } from "@mui/icons-material";
import { BRAND_NAME } from "@/lib/brand";
import { closeHintForGood, install, installWay, isHintClosedForGood, onInstallChange } from "@/lib/companion/install";

const FEATURES = [
  { icon: <ConfirmationNumber />, title: "Ticket", text: "Sign in and open the app once at home. After that, your check-in QR code works offline." },
  { icon: <CalendarMonth />, title: "Schedule", text: "Save the sessions you want to see. The app tells you if the time or room changes." },
  { icon: <MapIcon />, title: "Venue map", text: "If the event has a map, you can look up where a session is." },
  { icon: <Notifications />, title: "Notifications", text: "Turn on push messages and your phone reminds you 15 minutes before a saved session." },
];
const TEXT = {
  checking: "Checking if your browser can install it.",
  prompt: null,
  menu: "To install it, open the browser menu and choose \"Install app\" or \"Add to Home screen\". If you are in a private or incognito window, open this page in a normal one first.",
  ios: "To install it, open the Share menu and choose \"Add to Home Screen\".",
  computer: "The companion is made for phones. Open this page on your phone to install it.",
  installed: `${BRAND_NAME} is installed. You can open it from your home screen.`,
};

export default function InstallPage() {
  const way = useSyncExternalStore(onInstallChange, installWay, () => "checking" as const);
  const closed = useSyncExternalStore(onInstallChange, isHintClosedForGood, () => false);
  const phone = way !== "computer" && way !== "installed";
  return <Stack spacing={3} sx={{ width: "100%", maxWidth: 560, mx: "auto", px: 2, py: 3, flex: "1 0 auto" }}>
    <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
      <Image src="/companion/icon-192.png" alt="" width={64} height={64} style={{ borderRadius: 14 }} />
      <Typography component="h1" variant="h4">{BRAND_NAME} on your phone</Typography>
    </Stack>
    <Typography>Add {BRAND_NAME} to your home screen and you can show your ticket at the door even when your phone has no signal.</Typography>
    <Stack component="ul" spacing={2} sx={{ listStyle: "none", p: 0, m: 0 }}>
      {FEATURES.map(({ icon, title, text }) => <Stack key={title} component="li" direction="row" spacing={2}>
        <Box aria-hidden sx={{ color: "primary.main", pt: 0.25 }}>{icon}</Box>
        <Box><Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>{title}</Typography><Typography variant="body2" color="text.secondary">{text}</Typography></Box>
      </Stack>)}
    </Stack>
    {way !== "installed" && <Typography>The app is this website with its own icon. It is free, takes up hardly any storage and uses your normal account. You can delete it like any other app.</Typography>}
    <Stack spacing={1}>
      <Box role="status">{way === "menu" || way === "ios" ? <Alert severity="info">{TEXT[way]}</Alert> : <Typography>{TEXT[way]}</Typography>}</Box>
      {way === "prompt" && <Button variant="contained" onClick={() => void install().catch(() => undefined)} sx={{ minHeight: 48 }}>Install</Button>}
      <Button component={Link} href="/companion" variant={phone ? "outlined" : "contained"} sx={{ minHeight: 48 }}>{phone ? "Use it without installing" : "Open the companion"}</Button>
      {phone && (closed
        ? <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 1.5 }}>Okay, we won&apos;t show the hint in this browser again.</Typography>
        : <Button color="inherit" onClick={closeHintForGood} sx={{ minHeight: 48 }}>Don&apos;t show again</Button>)}
    </Stack>
  </Stack>;
}
