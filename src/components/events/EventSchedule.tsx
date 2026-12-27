import { 
  Box, 
  Typography, 
  Paper, 
  Stack, 
  Grid,
  Button,
  Chip
} from "@mui/material";
import { AccessTime, DirectionsWalk, LocationOn } from "@mui/icons-material";
import type { VenuePlace } from "@/types/schemas/event/venue-map";

const scheduleDateFormatter = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
});

const scheduleTimeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
});

interface ScheduleItem {
  id?: string;
  title: string;
  startTime: string; // ISO string
  endTime: string; // ISO string
  description?: string;
  location?: string;
  locationId?: string;
}

interface EventScheduleProps {
  schedule: ScheduleItem[] | unknown;
  venueLocations: VenuePlace[];
  /** Places on the street map, which have no route. */
  outdoorIds?: string[];
  /** Without a building plan there are no routes. */
  hasRoutes?: boolean;
}

export default function EventSchedule({ schedule, venueLocations, outdoorIds = [], hasRoutes = false }: EventScheduleProps) {
  if (!Array.isArray(schedule) || schedule.length === 0) {
    return null;
  }

  // Cast and validate items vaguely
  const items = (schedule as ScheduleItem[])
    // The same key as for the sessions on the map, so before filtering and sorting.
    .map((item, index) => ({ ...item, key: item.id || String(index) }))
    .filter(item => item.title && item.startTime && item.endTime)
    .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());

  if (items.length === 0) return null;

  // Group by day
  const groupedItems = items.reduce((acc, item) => {
    const date = new Date(item.startTime);
    const dateKey = scheduleDateFormatter.format(date);
    
    if (!acc[dateKey]) {
      acc[dateKey] = [];
    }
    acc[dateKey].push(item);
    return acc;
  }, {} as Record<string, typeof items>);

  const formatTime = (isoString: string) => {
    return scheduleTimeFormatter.format(new Date(isoString));
  };

  return (
    <Box>
      <Typography variant="h4" gutterBottom fontWeight="bold">Event Schedule</Typography>
      
      <Stack spacing={4}>
        {Object.entries(groupedItems).map(([dateKey, dayItems]) => (
          <Box key={dateKey}>
            <Box 
              sx={{ 
                position: 'sticky', 
                top: 80, 
                zIndex: 1, 
                bgcolor: 'background.paper', 
                py: 2,
                borderBottom: '1px solid',
                borderColor: 'divider',
                mb: 2
              }}
            >
              <Typography variant="h6" color="primary.main" fontWeight="bold">
                {dateKey}
              </Typography>
            </Box>

            <Stack spacing={2}>
              {dayItems.map((item) => {
                const place = venueLocations.find(({ id }) => id === item.locationId);
                return (
                <Paper 
                  key={item.id || `${dateKey}:${item.startTime}:${item.endTime || ""}:${item.title}`} 
                  variant="outlined" 
                  sx={{ 
                    p: 2,
                    position: 'relative',
                    // Keeps the place link above the card link, but both below the sticky day.
                    isolation: 'isolate',
                    transition: 'transform 0.2s, box-shadow 0.2s',
                    '&:hover': {
                      transform: 'translateX(4px)',
                      boxShadow: 2,
                      borderColor: 'primary.light'
                    }
                  }}
                >
                  <Grid container spacing={2} alignItems="flex-start">
                    {/* Time Column */}
                    <Grid size={{ xs: 12, sm: 3, md: 2 }}>
                      <Stack direction="row" alignItems="center" spacing={1} sx={{ color: 'text.secondary' }}>
                        <AccessTime fontSize="small" />
                        <Typography variant="body2" fontWeight="medium">
                          {formatTime(item.startTime)}
                        </Typography>
                      </Stack>
                      <Typography variant="caption" color="text.secondary" sx={{ ml: 3.5, display: 'block' }}>
                        to {formatTime(item.endTime)}
                      </Typography>
                    </Grid>

                    {/* Content Column */}
                    <Grid size={{ xs: 12, sm: 9, md: 10 }}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 1 }}>
                        <Typography variant="h6" component="h3" sx={{ fontSize: '1.1rem', fontWeight: 600 }}>
                          {item.title}
                        </Typography>
                        {place ? (
                          <Chip
                            component="a"
                            clickable
                            href={`#map-${place.id}`}
                            // In the label: MUI drops an `icon` element that a server component passes, which breaks hydration.
                            label={<Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}><LocationOn fontSize="small" />{place.name}</Box>}
                            aria-label={`Show ${place.name} on the map`}
                            variant="outlined"
                            color="primary"
                            sx={{ minHeight: 44, borderRadius: 999, position: "relative", zIndex: 1 }}
                          />
                        ) : item.location && (
                          <Box
                            sx={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 0.5,
                              px: 1,
                              py: 0.5,
                              border: "1px solid",
                              borderColor: "divider",
                              borderRadius: 999,
                              color: "text.secondary",
                            }}
                          >
                            <LocationOn fontSize="small" />
                            <Typography variant="caption">{item.location}</Typography>
                          </Box>
                        )}
                      </Box>
                      
                      {hasRoutes && !(place && outdoorIds.includes(place.id)) && (
                        <Button
                          href={`#go-${encodeURIComponent(item.key)}`}
                          aria-label={`Route to ${item.title}`}
                          // The link covers the whole card, so a tap anywhere on the session opens the route.
                          sx={{ minHeight: 44, mt: 0.5, px: 1, ml: -1, "&::after": { content: '""', position: "absolute", inset: 0 }, position: "static" }}
                        >
                          <DirectionsWalk fontSize="small" sx={{ mr: 0.5 }} />Route
                        </Button>
                      )}

                      {item.description && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>
                          {item.description}
                        </Typography>
                      )}
                    </Grid>
                  </Grid>
                </Paper>
                );
              })}
            </Stack>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
