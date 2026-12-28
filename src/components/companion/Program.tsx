"use client";
import { useState } from "react";
import { Alert, Box, Button, Card, CardContent, IconButton, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { Bookmark, BookmarkBorder, Directions } from "@mui/icons-material";
import type { CompanionBundle, SavedCompanionSession, SessionState } from "@/lib/companion/contract";
import { screenHash } from "@/lib/companion/view";
import { dayLabel, timeLabel } from "@/lib/events/schedule";

type Save = (key: string, saved: boolean) => void;
const timeOf = ({ start, end }: SessionState) => timeLabel({ start, end, day: start.slice(0, 10) });
export const whenAndWhere = (session: SessionState) => [`${dayLabel(session.start.slice(0, 10))}, ${timeOf(session)}`, session.place].filter(Boolean).join(", ");

/** Sessions that changed since the visitor last confirmed them. */
export function Changes({ saved, onSave }: { saved: SavedCompanionSession[]; onSave: Save }) {
  return saved.filter(({ before, removed }) => before || removed).map(session =>
    <Alert key={session.key} severity="warning" action={<Button color="inherit" aria-label={`Got it: ${session.title}`} onClick={() => onSave(session.key, !session.removed)}>Got it</Button>}>
      <Typography fontWeight={600}>{session.removed ? `Off the program: ${session.title}` : `Changed: ${session.title}`}</Typography>
      {session.before && <>
        <Typography>Now {whenAndWhere(session)}</Typography>
        <Typography>Before: {whenAndWhere(session.before)}</Typography>
      </>}
    </Alert>);
}

export default function Program({ bundle, saved, onSave }: { bundle: CompanionBundle; saved: SavedCompanionSession[]; onSave: Save }) {
  const [chosen, setChosen] = useState<"saved" | "all" | null>(null);
  const mode = chosen ?? (saved.length > 0 ? "saved" : "all");
  const keys = new Set(saved.map(({ key }) => key));
  const sessions = mode === "all" ? bundle.schedule : bundle.schedule.filter(({ key }) => keys.has(key));
  const days = [...new Set(sessions.map(({ start }) => start.slice(0, 10)))];
  return <Stack spacing={2}>
    <Typography component="h1" variant="h4">My schedule</Typography>
    <ToggleButtonGroup exclusive fullWidth value={mode} aria-label="Sessions to show" onChange={(_, value: "saved" | "all" | null) => { if (value) setChosen(value); }}>
      <ToggleButton value="saved" sx={{ minHeight: 48, color: "inherit" }}>Saved</ToggleButton>
      <ToggleButton value="all" sx={{ minHeight: 48, color: "inherit" }}>Full program</ToggleButton>
    </ToggleButtonGroup>
    <Changes saved={saved} onSave={onSave} />
    {sessions.length === 0 && <Typography>{mode === "all" ? "The program is not published yet." : "You have not saved any sessions. Open the full program and tap the bookmark of a session."}</Typography>}
    {days.map(day => <Stack key={day} spacing={1} component="section" aria-label={dayLabel(day, true)}>
      <Typography component="h2" variant="h5">{dayLabel(day, true)}</Typography>
      {sessions.filter(({ start }) => start.startsWith(day)).map(session => {
        const isSaved = keys.has(session.key);
        return <Card key={session.key} variant="outlined"><CardContent sx={{ display: "flex", gap: 1, "&:last-child": { pb: 2 } }}>
          <Box sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
            <Typography fontWeight={600}>{session.title}</Typography>
            <Typography>{timeOf(session)}</Typography>
            {session.place && <Typography color="text.secondary">{session.place}</Typography>}
            {session.description && <Typography color="text.secondary" sx={{ mt: 1, whiteSpace: "pre-line" }}>{session.description}</Typography>}
          </Box>
          <Stack>
            {session.savable && <IconButton aria-label={`Save ${session.title}`} aria-pressed={isSaved} color={isSaved ? "primary" : "default"} onClick={() => onSave(session.key, !isSaved)} sx={{ width: 48, height: 48 }}>
              {isSaved ? <Bookmark /> : <BookmarkBorder />}
            </IconButton>}
            {bundle.event.hasMap && session.placeId && <IconButton aria-label={`Way to ${session.title}`} href={screenHash(bundle.event.id, "map", session.key)} sx={{ width: 48, height: 48 }}><Directions /></IconButton>}
          </Stack>
        </CardContent></Card>;
      })}
    </Stack>)}
  </Stack>;
}
