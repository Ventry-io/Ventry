"use client";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { Button, IconButton, Paper, Typography } from "@mui/material";
import { Close } from "@mui/icons-material";
import { BRAND_NAME } from "@/lib/brand";
import { closeHintForNow, onInstallChange, showHint } from "@/lib/companion/install";

/** A small bar on phones that leads to the page about the companion. */
export default function InstallHint({ bottom = 8 }: { bottom?: number }) {
  const visible = useSyncExternalStore(onInstallChange, showHint, () => false);
  if (!visible) return null;
  return <Paper component="aside" aria-label="Install the app" elevation={6} sx={{
    position: "fixed", left: 8, right: 8, bottom: `calc(${bottom}px + env(safe-area-inset-bottom))`, zIndex: "snackbar",
    display: "flex", alignItems: "center", gap: 1, maxWidth: 480, mx: "auto", pl: 2, pr: 0.5, py: 0.5, borderRadius: 2,
  }}>
    <Typography variant="body2" sx={{ flex: 1, py: 0.5 }}><strong>{BRAND_NAME} on your phone.</strong> Ticket and schedule, also offline.</Typography>
    {/* A link inside the app keeps the offer of the browser, which a new page load would have to wait for. */}
    <Button component={Link} href="/companion/install" sx={{ minHeight: 48, flexShrink: 0 }}>Learn more</Button>
    <IconButton aria-label="Not now" onClick={closeHintForNow} sx={{ width: 48, height: 48 }}><Close fontSize="small" /></IconButton>
  </Paper>;
}
