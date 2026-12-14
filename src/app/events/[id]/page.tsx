import { prisma } from "@/lib/prisma/prisma";
import { notFound } from "next/navigation";
import { canEditEvent, getEventViewer, visibleEventWhere } from "@/lib/events/public-event";
import { calculateMaximumStaySurchargeCents, normalizeStayPolicy, resolveAccommodationHotels } from "@/lib/events/accommodation";
import {
  Container,
  Box,
  Typography,
  Grid,
  Paper,
  Stack,
  Button,
  Divider,
  Chip,
  Alert
} from "@mui/material";
import { 
  AccessTime, 
  ConfirmationNumber,
  Edit,
  Hotel,
  Palette
} from "@mui/icons-material";
import EventPageContent from "@/components/events/EventPageContent";
import { EventSiteFrame, EventSiteHeader, EventSiteStyles, pageBackgroundSx } from "@/components/events/site/EventSiteFrame";
import EventSiteNav from "@/components/events/site/EventSiteNav";
import type { SiteContext } from "@/components/events/site/PageBlocks";
import { loadTelegramFeeds } from "@/lib/events/telegram";
import { buildSiteCss, storageHost } from "@/lib/events/page-css";
import { normalizeEventPage } from "@/types/schemas/event/page";
import { ticketPriceLabel } from "@/lib/events/pricing";
import { centsToEuros } from "@/lib/money";
import EventRegistrationStatus from "@/components/events/EventRegistrationStatus";
import { qrTokenIfEligible } from "@/lib/tickets/qr-token";
import RegistrationCountdown from "@/components/events/RegistrationCountdown";
import EventSchedule from "@/components/events/EventSchedule";
import EventLocationMap from "@/components/events/EventLocationMap";
import SupportTicketPanel from "@/components/events/SupportTicketPanel";
import CommunitySection from "@/components/events/community/CommunitySection";
import type { SerializedEvent, SerializedProduct } from "@/types/event";
import { Suspense } from "react";
import PageLoadingState from "@/components/common/PageLoadingState";
import { hasCheckInIdentity, hasBillingAddress } from "@/lib/user/profile-completion";
import { AttendeeCard } from "./AttendeeCard";

const eventDateFormatter = new Intl.DateTimeFormat("en-US");

export default function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoadingState />}>
      <EventDetailPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function EventDetailPageContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string }>;
}) {
  const id = Number((await params).id);
  if (Number.isNaN(id)) notFound();

  const { message } = await searchParams;
  const viewer = await getEventViewer();
  const { session, user: bookingIdentity } = viewer;
  const event = await prisma.event.findFirst({
    where: visibleEventWhere(id, viewer),
    include: {
      location: true,
      products: {
        orderBy: { createdAt: "asc" }
      },
      registrations: {
        where: { status: { not: 'CANCELLED' } },
        select: {
          userId: true,
          preferences: true
        }
      },
      _count: {
        select: { registrations: true }
      }
    }
  });

  if (!event) notFound();

  const canEdit = canEditEvent(event, viewer);

  // If it was a scheduled draft, update its status to PUBLISHED proactively
  if (event.status === 'DRAFT' && event.publishAt && new Date(event.publishAt) <= new Date()) {
    await prisma.event.update({
      where: { id: event.id },
      data: { status: 'PUBLISHED' }
    });
  }

  // Check if user is registered
  const registration = session?.user?.id ? await prisma.registration.findUnique({
    where: {
      userId_eventId: {
        userId: session.user.id,
        eventId: id
      }
    },
    include: {
      payments: {
        orderBy: { createdAt: 'desc' }
      },
      registrationItems: { select: { priceAtBookingCents: true, product: { select: { type: true } } } }
    }
  }) : null;

  const canOpenSupportTicket = !!registration && registration.status !== "CANCELLED";
  const hasHotelRoom = canOpenSupportTicket && !!registration?.registrationItems.some((item) => item.product.type === "ACCOMMODATION");

  // Add expiresAt to the cast/serialization if needed, 
  // but Prisma already includes it in the object since we updated the schema.
  // I'll make sure the props passed to EventRegistrationStatus are correct.

  const pageDesign = normalizeEventPage(event.pageDesign);
  const { theme } = pageDesign;
  const home = pageDesign.pages[0];
  const siteCss = buildSiteCss(theme, storageHost()).css;
  const siteCtx: SiteContext = { eventId: event.id, homeSlug: home.slug, telegramSource: "public", telegram: await loadTelegramFeeds(home.blocks) };
  const priceLabel = ticketPriceLabel(event.products);
  const hasTickets = event.products.some(product => product.type === "TICKET");
  const startDate = new Date(event.startDate);
  const endDate = new Date(event.endDate);
  // eslint-disable-next-line react-hooks/purity -- Request-time calculation in an async server component.
  const eventEnded = endDate.getTime() < Date.now();
  const serializedProducts = event.products.map(p => ({
    id: p.id,
    name: p.name,
    priceCents: p.priceCents,
    description: p.description,
    type: p.type as SerializedProduct['type'],
    capacity: p.capacity,
    soldCount: p.soldCount
  }));
  const stayPolicy = normalizeStayPolicy(
    event.stayPolicy,
    serializedProducts,
    event.location?.name || event.name,
    event.startDate,
    event.endDate
  );
  const accommodationHotels = resolveAccommodationHotels(
    stayPolicy,
    serializedProducts,
    event.location?.name || event.name,
    event.startDate,
    event.endDate
  );
  const maximumStaySurchargeCents = calculateMaximumStaySurchargeCents(
    stayPolicy,
    serializedProducts,
    event.location?.name || event.name,
    event.startDate,
    event.endDate
  );
  const visibleUserIds = event.registrations
    .filter((registration) => {
      const preferences = registration.preferences as { showOnAttendees?: boolean } | null;
      return !!preferences?.showOnAttendees;
    })
    .map((registration) => registration.userId);
  const uniqueVisibleUserIds = Array.from(new Set(visibleUserIds));
  const visibleUsers = uniqueVisibleUserIds.length > 0
    ? await prisma.user.findMany({
        where: { id: { in: uniqueVisibleUserIds } },
        select: {
          id: true,
          name: true,
          country: true,
          profilePictures: {
            orderBy: [
              { order: 'asc' },
              { isPrimary: 'desc' },
              { createdAt: 'desc' }
            ],
            select: {
              signedUrl: true,
              isPrimary: true,
              order: true,
              createdAt: true
            }
          }
        }
      })
    : [];
  const visibleUsersById = new Map(visibleUsers.map(user => [user.id, user]));
  const attendees = event.registrations.map((registration, index) => {
    const preferences = registration.preferences as { showOnAttendees?: boolean } | null;
    if (!preferences?.showOnAttendees) {
      return {
        id: `anonymous-${index}`,
        name: "Anonymous",
        country: null,
        imageUrl: null
      };
    }

    const user = visibleUsersById.get(registration.userId);
    const primaryPicture = user?.profilePictures.find(p => p.isPrimary) || user?.profilePictures[0];

    return {
      id: user?.id || `anonymous-${index}`,
      name: user?.name || "Anonymous",
      country: user?.country || null,
      imageUrl: primaryPicture?.signedUrl || null
    };
  });

  // Serialize event for client components. Explicitly drop server-only fields: this object reaches
  // client components, so everything in it ships in the RSC payload (attendee list, unpublished draft).
  const { registrations: _registrations, pageDesignDraft: _draft, ownerId: _ownerId, lastDigestSentAt: _digest, ...publicEvent } = event;
  const serializedEvent: SerializedEvent = {
    ...publicEvent,
    startDate: event.startDate.toISOString(),
    endDate: event.endDate.toISOString(),
    stayPolicy,
    schedule: (event.schedule as unknown as SerializedEvent['schedule']) || [],
    products: serializedProducts
  };

  return (
    <Box sx={pageBackgroundSx(theme)}>
      <EventSiteStyles css={siteCss} />
      {/* Success Alert */}
      {message === 'update_success' && (
        <Container maxWidth="lg" sx={{ mt: 2 }}>
          <Alert severity="success" sx={{ borderRadius: 2 }}>
            Your registration preferences have been updated successfully.
          </Alert>
        </Container>
      )}

      {message === 'approval_pending' && (
        <Container maxWidth="lg" sx={{ mt: 2 }}>
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Your registration has been submitted and is awaiting admin approval before payment.
          </Alert>
        </Container>
      )}

      <EventSiteFrame theme={theme}>
        <EventSiteHeader theme={theme} name={event.name} imageUrl={event.imageUrl}>
          <Stack direction="row" flexWrap="wrap" gap={2}>
            <Typography>{eventDateFormatter.format(startDate)} – {eventDateFormatter.format(endDate)}</Typography>
            {event.location && <Typography>{event.location.city}, {event.location.country}</Typography>}
          </Stack>
        </EventSiteHeader>
        <EventSiteNav nav={pageDesign.nav} ctx={siteCtx} currentHref={`/events/${event.id}`} />
      </EventSiteFrame>

      {/* Content */}
      <Container maxWidth="lg" sx={{ py: 6 }}>
        <Grid container spacing={6}>
          {/* Main Info */}
          <Grid size={{ xs: 12, md: 8 }}>
            <EventSiteFrame theme={theme} sx={{ p: { xs: 0, md: 1 } }}>
            <EventPageContent blocks={home.blocks} ctx={siteCtx} slots={{
              about: <Box>
              <Typography variant="h4" gutterBottom fontWeight="bold">About this Event</Typography>
              <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary', fontSize: '1.1rem' }}>
                {event.description}
              </Typography>
            </Box>,
              location: event.location && (
              <Box>
                <Typography variant="h4" gutterBottom fontWeight="bold">Location</Typography>
                <Paper variant="outlined" sx={{ p: 3 }}>
                  <Typography variant="h6" gutterBottom>{event.location.name}</Typography>
                  <Typography>{event.location.address}</Typography>
                  <Typography>
                    {event.location.postalCode} {event.location.city}
                  </Typography>
                  <Typography>{[event.location.state, event.location.country].filter(Boolean).join(", ")}</Typography>
                  <EventLocationMap location={event.location} />
                </Paper>
              </Box>
            ),
              attendees: <Box>
              <Typography variant="h4" gutterBottom fontWeight="bold">Attendees</Typography>
              <Paper variant="outlined" sx={{ p: 3 }}>
                {attendees.length === 0 ? (
                  <Typography color="text.secondary">No attendees yet.</Typography>
                ) : (
                  <Grid container spacing={2}>
                    {attendees.map((attendee) => (
                      <Grid key={attendee.id} size={{ xs: 12, sm: 6, md: 4 }}>
                        <AttendeeCard attendee={attendee} />
                      </Grid>
                    ))}
                  </Grid>
                )}
              </Paper>
            </Box>,
            }}
              schedule={serializedEvent.schedule && serializedEvent.schedule.length > 0 && (
              <Box mb={6}>
                <EventSchedule schedule={serializedEvent.schedule} />
              </Box>
            )}
              community={event.communityEnabled && (
              <Box mb={6}>
                <CommunitySection
                  eventId={event.id}
                  eventEnded={eventEnded}
                  communityOpenAfterEnd={event.communityOpenAfterEnd}
                  currentUserId={session?.user?.id || null}
                  canModerate={canEdit}
                />
              </Box>
            )}
            />
            </EventSiteFrame>
          </Grid>

          {/* Registration Sidebar */}
          <Grid size={{ xs: 12, md: 4 }}>
            <Stack spacing={3} sx={{ position: 'sticky', top: 100 }}>
              {/* biome-ignore lint/correctness/useUniqueElementIds: fixed anchor target for notification links */}
              <Paper id="registration" elevation={4} sx={{ p: 4, borderRadius: 2, scrollMarginTop: 96 }}>
                <Typography variant="h5" gutterBottom fontWeight="bold">Registration</Typography>
                <Divider sx={{ mb: 3 }} />
                
                <Stack spacing={2} mb={4}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <AccessTime color="primary" />
                    <Box>
                      <Typography variant="subtitle2">Duration</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))} Days
                      </Typography>
                    </Box>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <ConfirmationNumber color="primary" />
                    <Box>
                      <Typography variant="subtitle2">Price Range</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {priceLabel || 'No ticket prices listed'}
                        {maximumStaySurchargeCents > 0 && <Typography component="span" variant="caption" display="block">+ Optional Hotel Extras (up to {centsToEuros(maximumStaySurchargeCents)}€)</Typography>}
                      </Typography>
                    </Box>
                  </Box>
                </Stack>

                {!hasTickets ? (
                  <Alert severity="info">No ticket or booking is required for this event.</Alert>
                ) : registration ? (
                  <EventRegistrationStatus 
                    registration={{
                      // Organizer notes (change reasons) and the scanning admin stay server-side (rule 15).
                      ...omitInternalRegistrationFields(registration),
                      expiresAt: registration.expiresAt?.toISOString(),
                      qrToken: qrTokenIfEligible(event.id, registration.ticketId, { ...registration, requireApproval: event.requireApproval }),
                    } as unknown as { id: string; status: string; ticketId: number; expiresAt?: string; qrToken: string | null; payments: { id: string; amountCents: number; paymentStatus: string; paymentProvider: string }[] }} 
                    event={serializedEvent}
                  />
                ) : (
                  <>
                    {(!bookingIdentity || !hasCheckInIdentity(bookingIdentity) || !hasBillingAddress(bookingIdentity)) && (
                      <Alert severity="info" sx={{ mb: 2 }}>
                        Booking requires your legal name and billing address. Add them before ticket sales open to avoid delays. Preparing your details does not reserve a ticket.
                        <Button fullWidth size="small" sx={{ mt: 1 }} href={`/complete-profile?intent=billing&callbackUrl=${encodeURIComponent(`/events/${event.id}`)}`}>
                          Prepare booking details
                        </Button>
                      </Alert>
                    )}
                    <Button 
                      fullWidth 
                      variant="contained" 
                      size="large" 
                      sx={{ py: 2, fontSize: '1.1rem' }}
                      href={`/events/${event.id}/register`}
                      disabled={!!(event.registrationOpensAt && new Date(event.registrationOpensAt) > new Date()) || !!(event.maxRegistrations && event._count.registrations >= event.maxRegistrations)}
                    >
                      {event.maxRegistrations && event._count.registrations >= event.maxRegistrations 
                        ? 'Registration Full' 
                        : 'Register Now'}
                    </Button>

                    {event.registrationOpensAt && new Date(event.registrationOpensAt) > new Date() && (
                      <Box sx={{ mt: 3 }}>
                        {/* eslint-disable-next-line react-hooks/purity -- server component, Date.now() is safe here */}
                        {new Date(event.registrationOpensAt).getTime() - Date.now()< 3 * 24 * 60 * 60 * 1000 ? (
                          <RegistrationCountdown opensAt={event.registrationOpensAt.toISOString()} />
                        ) : (
                          <Alert severity="info" icon={false} sx={{ textAlign: 'center' }}>
                            <Typography variant="body2" fontWeight="bold">
                              Registration opens on:
                            </Typography>
                            <Typography variant="h6">
                              {eventDateFormatter.format(new Date(event.registrationOpensAt))}
                            </Typography>
                          </Alert>
                        )}
                      </Box>
                    )}
                  </>
                )}

                {canEdit && (
                  <Button
                    fullWidth
                    variant="outlined"
                    color="secondary"
                    startIcon={<Edit />}
                    href={`/admin/events/${event.id}`}
                    sx={{ mt: 2 }}
                  >
                    Edit Event (Admin)
                  </Button>
                )}
                {canEdit && (
                  <Button
                    fullWidth
                    variant="outlined"
                    color="secondary"
                    startIcon={<Palette />}
                    href={`/admin/events/${event.id}/page-designer`}
                    sx={{ mt: 1 }}
                  >
                    Design this page
                  </Button>
                )}

                {event.maxRegistrations && (
                  <Box sx={{ mt: 2, textAlign: 'center' }}>
                    <Typography variant="caption" color="text.secondary">
                      {event._count.registrations} / {event.maxRegistrations} spots taken
                    </Typography>
                  </Box>
                )}
              </Paper>

              {hasHotelRoom && (
                <Button variant="outlined" href={`/events/${event.id}/room`} startIcon={<Hotel />}>
                  Hotel room &amp; roommates
                </Button>
              )}

              {canOpenSupportTicket && registration && (
                <SupportTicketPanel
                  eventId={event.id}
                  registrationId={registration.id}
                />
              )}

              {hasTickets && <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="h6" gutterBottom>Includes</Typography>
                <Stack direction="row" flexWrap="wrap" gap={1}>
                  <Chip label="Badge" variant="outlined" />
                  <Chip label="Event Access" variant="outlined" />
                  <Chip label="Workshops" variant="outlined" />
                  {accommodationHotels.length > 0 && (
                    <Chip label="Hotel Support" variant="outlined" />
                  )}
                </Stack>
              </Paper>}
            </Stack>
          </Grid>
        </Grid>
      </Container>
    </Box>
  );
}

function omitInternalRegistrationFields<T extends { notes: unknown; checkedInByAdminId: unknown }>(registration: T) {
  const { notes: _notes, checkedInByAdminId: _admin, ...rest } = registration;
  return rest;
}
