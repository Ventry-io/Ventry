"use client";

import { useState } from "react";
import { Add, ContentCopy, DeleteOutline, LocationOn, WarningAmber } from "@mui/icons-material";
import { Box, Button, ButtonBase, Chip, IconButton, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { dayLabel, type ScheduleEntry, timeLabel } from "@/lib/events/schedule";

/** All sessions as a list, one block per day. */
export default function ScheduleOverview({ entries, days, hasPlaces, onAdd, onEdit, onDuplicate, onDelete }: {
  entries: ScheduleEntry[]; days: string[]; hasPlaces: boolean;
  onAdd: (day: string) => void; onEdit: (entry: ScheduleEntry) => void; onDuplicate: (entry: ScheduleEntry) => void; onDelete: (entry: ScheduleEntry) => void;
}) {
  const [query, setQuery] = useState("");
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const [problemsChosen, setProblemsChosen] = useState(false);

  const allDays = [...new Set([...days, ...entries.map(({ day }) => day)])].sort();
  const day = chosenDay !== null && allDays.includes(chosenDay) ? chosenDay : null;
  const problemCount = entries.filter(({ problems }) => problems.length > 0).length;
  const onlyProblems = problemsChosen && problemCount > 0;
  const search = query.trim().toLowerCase();
  const found = entries.filter(({ item, place, problems }) => (!onlyProblems || problems.length > 0)
    && [item.title, place?.name ?? item.location, item.description].some(text => (text ?? "").toLowerCase().includes(search)));
  const shownDays = allDays.filter(value => (day === null || value === day)
    && ((!search && !onlyProblems) || found.some(entry => entry.day === value)));

  return <Stack spacing={2}>
    {entries.length > 0 && <TextField type="search" size="small" fullWidth label="Search by title, location or description" value={query} onChange={event => setQuery(event.target.value)} />}
    {(allDays.length > 1 || problemCount > 0) && <Stack direction="row" role="group" aria-label="Filter sessions" sx={{ flexWrap: "wrap", gap: 1 }}>
      {allDays.length > 1 && [null, ...allDays].map(value => <Chip key={value ?? "all"} clickable aria-pressed={value === day} onClick={() => setChosenDay(value)}
        color={value === day ? "primary" : "default"} variant={value === day ? "filled" : "outlined"}
        label={value === null ? `All days (${entries.length})` : `${dayLabel(value)} (${entries.filter(entry => entry.day === value).length})`} />)}
      {problemCount > 0 && <Chip clickable aria-pressed={onlyProblems} onClick={() => setProblemsChosen(!onlyProblems)} icon={<WarningAmber />}
        color="warning" variant={onlyProblems ? "filled" : "outlined"} label={`To check (${problemCount})`} />}
    </Stack>}

    {shownDays.map(value => {
      const sessions = found.filter(entry => entry.day === value);
      const label = dayLabel(value, true);
      return <Box component="section" key={value} aria-label={label}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1, mb: 1 }}>
          <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>{label}</Typography>
          {value && <Button size="small" startIcon={<Add />} aria-label={`Add session on ${label}`} onClick={() => onAdd(value)}>Add</Button>}
        </Stack>
        <Paper variant="outlined" sx={{ overflow: "hidden" }}>
          {sessions.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No sessions on this day.</Typography>}
          {sessions.map(entry => {
            const { id, item, place, problems } = entry;
            const location = place ? [place.name, place.floor].filter(Boolean).join(", ") : item.location?.trim();
            return <Stack key={id} direction="row" sx={{ alignItems: "center", "& + &": { borderTop: 1, borderColor: "divider" } }}>
              <ButtonBase aria-label={`Edit ${item.title}`} onClick={() => onEdit(entry)} sx={{
                flex: 1, minWidth: 0, p: 1.5, display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: "flex-start", justifyContent: "flex-start",
                columnGap: 2, textAlign: "left", "&:hover, &.Mui-focusVisible": { bgcolor: "action.hover" },
              }}>
                <Typography component="span" variant="body2" color="text.secondary" sx={{ width: { sm: 170 }, flexShrink: 0, lineHeight: 1.7 }}>{timeLabel(entry)}</Typography>
                <Box component="span" sx={{ display: "block", flex: 1, minWidth: 0, width: "100%", overflowWrap: "anywhere" }}>
                  <Typography component="span" sx={{ display: "block", fontWeight: 600 }}>{item.title}</Typography>
                  <Typography component="span" variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                    <LocationOn sx={{ fontSize: 16 }} color={place ? "primary" : "inherit"} />
                    {location ? `${location}${hasPlaces && !place ? " (not on the map)" : ""}` : "No location"}
                  </Typography>
                  {item.description && <Typography component="span" variant="body2" color="text.secondary" noWrap sx={{ display: "block" }}>{item.description}</Typography>}
                  {problems.map(problem => <Typography key={problem} component="span" variant="body2" color="warning.main" sx={{ display: "flex", gap: 0.5 }}>
                    <WarningAmber sx={{ fontSize: 16, mt: 0.25 }} />{problem}
                  </Typography>)}
                </Box>
              </ButtonBase>
              <Tooltip title="Duplicate"><IconButton aria-label={`Duplicate ${item.title}`} onClick={() => onDuplicate(entry)}><ContentCopy fontSize="small" /></IconButton></Tooltip>
              <Tooltip title="Delete"><IconButton aria-label={`Delete ${item.title}`} onClick={() => onDelete(entry)} sx={{ mr: 0.5 }}><DeleteOutline fontSize="small" /></IconButton></Tooltip>
            </Stack>;
          })}
        </Paper>
      </Box>;
    })}
    {shownDays.length === 0 && <Typography color="text.secondary">{entries.length ? "No sessions found." : "No sessions yet."}</Typography>}
  </Stack>;
}
