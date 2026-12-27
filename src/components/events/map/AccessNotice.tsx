"use client";
import { Alert, Button, CircularProgress, Stack, Typography } from "@mui/material";
import type { AccessState, VenueAccess } from "./useVenueAccess";

const MESSAGES: Record<Exclude<AccessState, "idle" | "checking" | "inside" | "released">, string> = {
  outside: "Du bist nicht in der Venue",
  unclear: "Dein Standort ist zu ungenau. Bitte versuche es erneut.",
  invalid: "Dein Gerät liefert keine brauchbaren Standortdaten. Bitte versuche es erneut.",
  denied: "Der Zugriff auf deinen Standort ist blockiert. Erlaube ihn in den Browser-Einstellungen für diese Seite und prüfe erneut.",
  unavailable: "Dein Standort ist gerade nicht verfügbar. Bitte versuche es erneut.",
  timeout: "Die Standortabfrage hat zu lange gedauert. Bitte versuche es erneut.",
  stale: "Dein Standort ist veraltet. Bitte prüfe ihn erneut.",
  "no-navigation": "Für diese Venue ist noch keine Navigation verfügbar.",
};

/** Why there is no route right now. Empty while the visitor is inside. */
export default function AccessNotice({ access }: { access: VenueAccess }) {
  const { state } = access;
  if (state === "idle" || state === "inside" || state === "released") return null;
  if (state === "checking") return <Stack direction="row" alignItems="center" gap={1.5} role="status" lang="de">
    <CircularProgress size={22} aria-hidden /><Typography>Dein Standort wird geprüft…</Typography>
  </Stack>;
  return <Stack spacing={1} alignItems="flex-start" lang="de">
    <Alert severity={state === "no-navigation" ? "info" : "warning"} sx={{ width: "100%", boxSizing: "border-box" }}>{MESSAGES[state]}</Alert>
    {state !== "no-navigation" && <Button variant="outlined" onClick={access.start} sx={{ minHeight: 44 }}>Standort erneut prüfen</Button>}
  </Stack>;
}
