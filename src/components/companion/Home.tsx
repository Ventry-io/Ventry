import { Alert, Button, Card, CardContent, Chip, FormControl, InputLabel, NativeSelect, Stack, Typography } from "@mui/material";
import type { CompanionBundle, CompanionEvent, SavedCompanionSession } from "@/lib/companion/contract";
import { clockIn } from "@/lib/companion/program";
import { nextSession, screenHash } from "@/lib/companion/view";
import { Changes, whenAndWhere } from "./Program";
import { admission } from "./Ticket";

const dates = ({ startDate, endDate }: CompanionEvent) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).formatRange(new Date(startDate), new Date(endDate));

export default function Home({ bundle, events, saved, onSave, now }: {
  bundle: CompanionBundle; events: CompanionEvent[]; saved: SavedCompanionSession[]; onSave: (key: string, saved: boolean) => void; now: number;
}) {
  const { event, registration, ticket } = bundle;
  // The phone of a visitor shows the time at the venue.
  const next = nextSession(saved, clockIn(Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(now)) ?? "");
  return <Stack spacing={2}>
    <Typography component="h1" variant="h4" sx={{ overflowWrap: "anywhere" }}>{event.name}</Typography>
    <Typography>{[dates(event), event.place].filter(Boolean).join(", ")}</Typography>
    {events.length > 1 && <FormControl fullWidth>
      <InputLabel htmlFor="companion-event" variant="standard">Event</InputLabel>
      <NativeSelect id="companion-event" value={event.id} onChange={({ target }) => { window.location.hash = screenHash(Number(target.value), "home"); }} sx={{ minHeight: 48 }}>
        {events.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </NativeSelect>
    </FormControl>}
    {event.cancelled && <Alert severity="error">The organizer cancelled this event.</Alert>}
    {registration.payBy && Date.parse(registration.payBy) > now && <Alert severity="warning" action={<Button color="inherit" href={`/events/${event.id}`}>Open event</Button>}>
      Pay by {new Date(registration.payBy).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}, or your registration expires. Paying needs a connection.
    </Alert>}
    <Changes saved={saved} onSave={onSave} />
    <Card variant="outlined"><CardContent><Stack spacing={1.5}>
      <Typography component="h2" variant="h5">Next saved session</Typography>
      {next ? <>
        <Typography fontWeight={600} sx={{ overflowWrap: "anywhere" }}>{next.title}</Typography>
        <Typography>{whenAndWhere(next)}</Typography>
      </> : <Typography>{saved.length ? "No more saved sessions." : "Save sessions in the program to see them here."}</Typography>}
      <Button variant="outlined" href={screenHash(event.id, "schedule")} sx={{ minHeight: 48 }}>Open my schedule</Button>
    </Stack></CardContent></Card>
    <Card variant="outlined"><CardContent><Stack spacing={1.5}>
      <Typography component="h2" variant="h5">Registration</Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        <Chip label={admission(bundle)} color={ticket.qr ? "success" : "warning"} />
        <Chip label={`Ticket ${ticket.number}`} variant="outlined" />
        {registration.tier && <Chip label={registration.tier} variant="outlined" />}
      </Stack>
      <Button variant="contained" href={screenHash(event.id, "ticket")} sx={{ minHeight: 48 }}>Show my ticket</Button>
    </Stack></CardContent></Card>
    <Button href={screenHash(event.id, "notifications")} sx={{ minHeight: 48 }}>Notifications and settings</Button>
    <Button href={`/events/${event.id}`} sx={{ minHeight: 48 }}>Event page</Button>
  </Stack>;
}
