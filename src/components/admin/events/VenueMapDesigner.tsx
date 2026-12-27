"use client";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Stack, Tab, Tabs, Typography } from "@mui/material";
import { Undo } from "@mui/icons-material";
import { navigationProblems } from "@/lib/events/panel-route";
import type { SerializedLocation } from "@/types/event";
import { VenueMapSchema, type VenueMap } from "@/types/schemas/event/venue-map";
import IndoorMapDesigner from "./IndoorMapDesigner";
import OutdoorMapDesigner from "./OutdoorMapDesigner";

/** Every building has at least one floor, so the designer never starts empty. */
const withFloor = (map: VenueMap): VenueMap => map.floors.length ? map
  : { ...map, floors: [{ id: "ground", name: "Ground floor", url: null, widthMeters: 60, aspect: 0.6 }] };

export default function VenueMapDesigner({ eventId, initial, revision: loadedRevision, address, canWrite }: {
  eventId: number; initial: VenueMap; /** Of the stored map that `initial` came from. */ revision: string; address: SerializedLocation | null; canWrite: boolean;
}) {
  const [{ map, past }, setState] = useState(() => ({ map: withFloor(initial), past: [] as VenueMap[] }));
  const typedIn = useRef<Element | null>(null);
  const [saved, setSaved] = useState(() => JSON.stringify(withFloor(initial)));
  const [revision, setRevision] = useState(loadedRevision);
  const [area, setArea] = useState<"building" | "outside">("building");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ severity: "success" | "error"; text: string } | null>(null);
  const current = JSON.stringify(map);
  const dirty = current !== saved;
  const validation = VenueMapSchema.safeParse(map);
  // Compares all rooms with each other, so it may lag behind while typing or dragging.
  // Null while the server renders: this work belongs in the organizer's browser.
  const settled = useDeferredValue<VenueMap | null>(map, null);
  const problems = useMemo(() => settled && navigationProblems(settled), [settled]);

  const change = (update: (old: VenueMap) => VenueMap) => {
    // Everything typed into one field is a single step for "Undo".
    const field = document.activeElement?.matches("input:not([type=checkbox]), textarea") ? document.activeElement : null;
    const sameField = !!field && field === typedIn.current;
    typedIn.current = field;
    setState(old => ({ map: update(old.map), past: sameField ? old.past : [...old.past.slice(-49), old.map] }));
  };
  const undo = () => {
    typedIn.current = null;
    setState(old => old.past.length ? { map: old.past[old.past.length - 1], past: old.past.slice(0, -1) } : old);
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await task();
    } catch (error) {
      setMessage({ severity: "error", text: error instanceof Error ? error.message : "Something went wrong. Please retry." });
    } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    const response = await fetch(`/api/admin/event/${eventId}/venue-map`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ map, revision }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(Array.isArray(data.error) ? data.error[0]?.message : data.error || "Saving failed");
    setSaved(current);
    setRevision(data.revision);
    setMessage({ severity: "success", text: "Map saved. Visitors of the event page see it now." });
  });

  return <Stack spacing={2}>
    <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
      <Typography variant="h5" component="h1">Venue map</Typography>
      <Stack direction="row" gap={1} alignItems="center">
        <Typography variant="body2" role="status">{dirty ? "Unsaved changes" : "Saved"}</Typography>
        <Button startIcon={<Undo />} onClick={undo} disabled={!past.length || busy} sx={{ minHeight: 44 }}>Undo</Button>
        <Button variant="contained" onClick={() => void save()} disabled={!canWrite || busy || !dirty || !validation.success}>Save map</Button>
      </Stack>
    </Stack>
    {!canWrite && <Alert severity="info">You have read-only access to this event.</Alert>}
    {message && <Alert severity={message.severity} onClose={() => setMessage(null)}>{message.text}</Alert>}
    {!validation.success && <Alert severity="warning">{validation.error.issues[0].message}</Alert>}
    {problems && (problems.length > 0 ? <Alert severity="info">
      <Typography variant="body2">Navigation between sessions is not ready. You can save the map anyway.</Typography>
      <Box component="ul" aria-label="Missing for navigation" sx={{ m: 0, pl: 2.5 }}>{problems.map(problem => <li key={problem}>{problem}</li>)}</Box>
    </Alert> : <Alert severity="success">Navigation between sessions is ready.</Alert>)}
    <Tabs value={area} onChange={(_, value) => setArea(value)} aria-label="Map area">
      <Tab value="building" label="Building" />
      <Tab value="outside" label="Outside" />
    </Tabs>
    {area === "building"
      ? <IndoorMapDesigner eventId={eventId} map={map} onChange={change} canWrite={canWrite} busy={busy} run={task => void run(task)} />
      : <OutdoorMapDesigner eventId={eventId} map={map} onChange={change} address={address} canWrite={canWrite} busy={busy} run={task => void run(task)} />}
  </Stack>;
}
