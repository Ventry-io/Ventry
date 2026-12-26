"use client";

import { useRef, useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import type { DateSelectArg, EventApi, EventClickArg, EventDropArg } from '@fullcalendar/core';
import type { EventResizeDoneArg } from '@fullcalendar/interaction';
import { Add } from '@mui/icons-material';
import { Box, Paper, Dialog, DialogTitle, DialogContent, DialogActions, Button, FormControlLabel, Grid, MenuItem, Snackbar, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup } from '@mui/material';

import { clockTime, eventDays, localDay, nextSlot, type ScheduleEntry, type ScheduleItem, scheduleEntries, scheduleItemId, shiftEnd, timeProblem } from '@/lib/events/schedule';
import type { VenuePlace } from '@/types/schemas/event/venue-map';
import ScheduleOverview from './ScheduleOverview';

interface ScheduleCalendarBuilderProps {
  items: ScheduleItem[];
  onChange: (items: ScheduleItem[]) => void;
  eventStartDate?: Date | string;
  eventEndDate?: Date | string;
  /** Places on the venue map that a session can be linked to. */
  venueLocations?: VenuePlace[];
}

/** The place a session is linked to, or else the only place with the same name as its text. */
function findPlace(places: VenuePlace[], { locationId, location }: Pick<ScheduleItem, 'locationId' | 'location'>) {
  const linked = places.find(place => place.id === locationId);
  const name = location?.trim().toLowerCase();
  if (linked || !name) return linked;
  const matches = places.filter(place => place.name.toLowerCase() === name);
  return matches.length === 1 ? matches[0] : undefined;
}

export default function ScheduleCalendarBuilder({ items, onChange, eventStartDate, eventEndDate, venueLocations = [] }: ScheduleCalendarBuilderProps) {
  const calendarRef = useRef<FullCalendar>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  /** The date range on screen, as the calendar names it, and its day for the date picker. */
  const [shown, setShown] = useState({ title: '', day: '' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ScheduleItem | null>(null);
  const [fromMap, setFromMap] = useState(true);
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [deleted, setDeleted] = useState<{ item: ScheduleItem; index: number } | null>(null);
  const hasPlaces = venueLocations.length > 0;
  const days = eventDays(eventStartDate, eventEndDate);
  const entries = scheduleEntries(items, venueLocations, days);
  const timeError = editingItem && timeProblem(editingItem.startTime, editingItem.endTime ?? '');

  const openDialog = (item: ScheduleItem) => {
    const place = findPlace(venueLocations, item);
    const times = { startTime: clockTime(item.startTime), endTime: clockTime(item.endTime) };
    setEditingItem({ ...item, ...times, ...(place && { locationId: place.id, location: place.name }) });
    // Text that is not on the map stays editable as text, so that saving does not lose it.
    setFromMap(!!place || !item.location?.trim());
    setDialogOpen(true);
  };

  const handleFromMapChange = (checked: boolean) => {
    setFromMap(checked);
    const place = checked && editingItem ? findPlace(venueLocations, editingItem) : undefined;
    if (place) setEditingItem(prev => prev ? { ...prev, locationId: place.id, location: place.name } : null);
  };

  const addSession = (day: string) => openDialog({ title: '', location: '', description: '', ...nextSlot(day, entries) });
  const addAnywhere = () => addSession(days[0] ?? entries[0]?.day ?? clockTime(new Date().toISOString()).slice(0, 10));
  const editSession = ({ id, item }: ScheduleEntry) => openDialog({ ...item, id });
  const duplicateSession = ({ item }: ScheduleEntry) => openDialog({ ...item, id: undefined });

  const mappedEvents = items.map((item, index) => ({
    id: scheduleItemId(item, index),
    title: item.title,
    start: clockTime(item.startTime),
    end: clockTime(item.endTime) || undefined,
  }));

  const openDatePicker = () => {
    try {
      dateInput.current?.showPicker();
    } catch {
      // Older browsers open it, or at least let the organizer type a date.
      dateInput.current?.focus();
    }
  };

  const handleDateSelect = (selectInfo: DateSelectArg) => {
    // The month view and the all-day row only know the day.
    if (selectInfo.allDay) addSession(selectInfo.startStr.slice(0, 10));
    else openDialog({ title: '', startTime: selectInfo.startStr, endTime: selectInfo.endStr, location: '', description: '' });
    selectInfo.view.calendar.unselect(); // clear date selection
  };

  const handleEventClick = (clickInfo: EventClickArg) => {
    const entry = entries.find(({ id }) => id === clickInfo.event.id);
    if (entry) editSession(entry);
  };

  const handleEventDrop = (dropInfo: EventDropArg) => {
    // A session needs a start and an end time, which the all-day row does not have.
    if (dropInfo.event.allDay) dropInfo.revert();
    else updateEventFromCalendar(dropInfo.event);
  };

  const handleEventResize = (resizeInfo: EventResizeDoneArg) => {
    updateEventFromCalendar(resizeInfo.event);
  };

  const updateEventFromCalendar = (eventInput: EventApi) => {
    const updatedItems = items.map((item, index) => {
      const matchId = scheduleItemId(item, index);
      if (matchId === eventInput.id) {
        return {
          ...item,
          startTime: clockTime(eventInput.startStr),
          // The calendar draws a session without an end for one hour.
          endTime: clockTime(eventInput.endStr) || shiftEnd('2000-01-01T00:00', '2000-01-01T01:00', clockTime(eventInput.startStr))
        };
      }
      return item;
    });
    onChange(updatedItems);
  };

  const handleSave = () => {
    if (!editingItem) return;
    const place = hasPlaces && fromMap ? venueLocations.find(({ id }) => id === editingItem.locationId) : undefined;
    const savedItem: ScheduleItem = {
      ...editingItem,
      locationId: place?.id,
      location: hasPlaces && fromMap ? place?.name ?? '' : editingItem.location,
    };

    if (savedItem.id) {
      // Update existing
      const updatedItems = items.map((item, index) => {
        const matchId = scheduleItemId(item, index);
        if (matchId === savedItem.id) {
          return savedItem;
        }
        return item;
      });
      onChange(updatedItems);
    } else {
      // Add new
      onChange([...items, { ...savedItem, id: `item-${Date.now()}` }]);
    }
    setDialogOpen(false);
  };

  const deleteSession = (id: string | undefined) => {
    const index = items.findIndex((item, position) => scheduleItemId(item, position) === id);
    if (index < 0) return;
    setDeleted({ item: { ...items[index], id }, index });
    onChange(items.filter((_, position) => position !== index));
    setDialogOpen(false);
  };

  const undoDelete = () => {
    if (deleted) onChange(items.toSpliced(deleted.index, 0, deleted.item));
    setDeleted(null);
  };

  return (
    <Box>
      <Stack direction="row" sx={{ flexWrap: 'wrap', justifyContent: 'space-between', gap: 1.5, mb: 2 }}>
        <ToggleButtonGroup exclusive size="small" aria-label="View" value={view} onChange={(_, value: typeof view | null) => { if (value) setView(value); }}>
          <ToggleButton value="list" sx={{ px: 2, textTransform: 'none' }}>List</ToggleButton>
          <ToggleButton value="calendar" sx={{ px: 2, textTransform: 'none' }}>Calendar</ToggleButton>
        </ToggleButtonGroup>
        <Button variant="contained" startIcon={<Add />} onClick={addAnywhere}>Add session</Button>
      </Stack>

      {view === 'list' ? (
        <ScheduleOverview entries={entries} days={days} hasPlaces={hasPlaces} onAdd={addSession} onEdit={editSession} onDuplicate={duplicateSession} onDelete={({ id }) => deleteSession(id)} />
      ) : (
      <Paper variant="outlined" sx={theme => ({
        p: { xs: 1, sm: 2 }, minHeight: 600,
        // FullCalendar is white by default, also in dark mode.
        '& .fc': { '--fc-page-bg-color': (theme.vars ?? theme).palette.background.paper, '--fc-border-color': (theme.vars ?? theme).palette.divider },
        '& .fc-toolbar': { flexWrap: 'wrap', gap: 1 },
        '& .fc-pickDate-button.fc-button': {
          bgcolor: 'transparent', border: 0, color: 'text.primary', fontSize: '1.4rem', fontWeight: 600, minHeight: 44,
          '&::after': { content: '"\\25BE"', ml: 1 }, '&:hover, &:active': { bgcolor: 'action.hover', color: 'text.primary' },
        },
        position: 'relative',
      })}>
        {/* Only the browser's date picker is visible. It opens below this input, so the input sits behind the title. */}
        <Box component="input" type="date" ref={dateInput} aria-label="Go to date" tabIndex={-1} value={shown.day}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => { if (e.target.value) calendarRef.current?.getApi().gotoDate(e.target.value); }}
          sx={{ position: 'absolute', top: 16, left: '50%', transform: 'translateX(-50%)', width: 150, height: 40, opacity: 0, pointerEvents: 'none' }} />
        <FullCalendar
          ref={calendarRef}
          plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          customButtons={{ pickDate: { text: shown.title, hint: 'Pick a date', click: openDatePicker } }}
          datesSet={({ view: { title, calendar } }) => setShown({ title, day: localDay(calendar.getDate()) ?? '' })}
          headerToolbar={{
            left: 'prev,next today',
            center: 'pickDate',
            right: 'dayGridMonth,timeGridWeek,timeGridDay'
          }}
          initialDate={eventStartDate || new Date()}
          editable={true}
          selectable={true}
          selectMirror={true}
          dayMaxEvents={true}
          slotEventOverlap={false}
          events={mappedEvents}
          select={handleDateSelect}
          eventClick={handleEventClick}
          eventDrop={handleEventDrop}
          eventResize={handleEventResize}
          height="auto"
        />
      </Paper>
      )}

      <Snackbar
        open={!!deleted}
        autoHideDuration={8000}
        onClose={(_, reason) => { if (reason !== 'clickaway') setDeleted(null); }}
        message={deleted ? `Deleted "${deleted.item.title}"` : ''}
        action={<Button color="inherit" size="small" onClick={undoDelete}>Undo</Button>}
      />

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingItem?.id ? 'Edit session' : 'Add session'}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 1 }}>
            <Grid size={{ xs: 12 }}>
              <TextField
                fullWidth
                label="Session title"
                value={editingItem?.title || ''}
                onChange={(e) => setEditingItem(prev => prev ? { ...prev, title: e.target.value } : null)}
              />
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <TextField
                fullWidth
                type="datetime-local"
                label="Start time"
                InputLabelProps={{ shrink: true }}
                value={editingItem?.startTime ?? ''}
                onChange={(e) => setEditingItem(prev => prev ? { ...prev, startTime: e.target.value, endTime: shiftEnd(prev.startTime, prev.endTime ?? '', e.target.value) } : null)}
              />
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <TextField
                fullWidth
                type="datetime-local"
                label="End time"
                InputLabelProps={{ shrink: true }}
                value={editingItem?.endTime ?? ''}
                error={!!timeError}
                helperText={timeError}
                onChange={(e) => setEditingItem(prev => prev ? { ...prev, endTime: e.target.value } : null)}
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              {hasPlaces && (
                <FormControlLabel
                  control={<Switch checked={fromMap} onChange={(_, checked) => handleFromMapChange(checked)} />}
                  label="Pick the location from the venue map"
                  sx={{ mb: 1.5 }}
                />
              )}
              {hasPlaces && fromMap ? (
                <TextField
                  select
                  fullWidth
                  label="Location"
                  value={venueLocations.some(({ id }) => id === editingItem?.locationId) ? editingItem?.locationId : ''}
                  onChange={(e) => {
                    const place = venueLocations.find(({ id }) => id === e.target.value);
                    setEditingItem(prev => prev ? { ...prev, locationId: place?.id, location: place?.name ?? '' } : null);
                  }}
                  helperText="Visitors see this session at the location on the map and can navigate there. A room is listed if visitors can go there."
                >
                  <MenuItem value="">No location</MenuItem>
                  {venueLocations.map(({ id, name, floor }) => (
                    <MenuItem key={id} value={id}>{floor ? `${name}, ${floor}` : name}</MenuItem>
                  ))}
                </TextField>
              ) : (
                <TextField
                  fullWidth
                  label="Location"
                  value={editingItem?.location || ''}
                  // Typed text no longer means the place that was picked before.
                  onChange={(e) => setEditingItem(prev => prev ? { ...prev, locationId: undefined, location: e.target.value } : null)}
                  helperText={hasPlaces
                    ? 'Shown as text only. Visitors cannot find this session on the map.'
                    : 'Add locations to the venue map to pick them here.'}
                />
              )}
            </Grid>
            <Grid size={{ xs: 12 }}>
              <TextField
                fullWidth
                multiline
                rows={3}
                label="Description"
                value={editingItem?.description || ''}
                onChange={(e) => setEditingItem(prev => prev ? { ...prev, description: e.target.value } : null)}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          {editingItem?.id && (
            <Button color="error" onClick={() => deleteSession(editingItem.id)} sx={{ mr: 'auto' }}>
              Delete
            </Button>
          )}
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleSave} disabled={!editingItem?.title.trim() || !!timeError}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
