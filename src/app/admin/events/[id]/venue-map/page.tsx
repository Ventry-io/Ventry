import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { Box } from "@mui/material";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { mapRevision } from "@/lib/events/map-revision";
import { prisma } from "@/lib/prisma/prisma";
import { normalizeVenueMap } from "@/types/schemas/event/venue-map";
import PageLoadingState from "@/components/common/PageLoadingState";
import VenueMapDesigner from "@/components/admin/events/VenueMapDesigner";

export default function AdminVenueMapPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageLoadingState />}>
      <AdminVenueMapContent params={params} />
    </Suspense>
  );
}

async function AdminVenueMapContent({ params }: { params: Promise<{ id: string }> }) {
  const eventId = Number((await params).id);
  if (!Number.isInteger(eventId)) notFound();
  const auth = await checkEventAdminAuth(eventId);
  if (!auth.authorized) {
    if (auth.error === "Event not found") notFound();
    redirect(`/login?callbackUrl=/admin/events/${eventId}/venue-map`);
  }
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { venueMap: true, location: { select: { name: true, address: true, city: true, state: true, country: true, postalCode: true } } },
  });
  if (!event) notFound();
  return (
    <Box sx={{ py: 2 }}>
      <VenueMapDesigner key={eventId} eventId={eventId} initial={normalizeVenueMap(event.venueMap)} revision={mapRevision(event.venueMap)} address={event.location} canWrite={Boolean(auth.canWrite)} />
    </Box>
  );
}
