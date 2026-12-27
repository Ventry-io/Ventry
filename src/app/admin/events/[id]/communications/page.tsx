import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { Box } from "@mui/material";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { prisma } from "@/lib/prisma/prisma";
import PageLoadingState from "@/components/common/PageLoadingState";
import CommunicationCenter from "@/components/admin/communications/CommunicationCenter";

export default function AdminEventCommunicationsPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageLoadingState />}>
      <AdminEventCommunicationsPageContent params={params} />
    </Suspense>
  );
}

async function AdminEventCommunicationsPageContent({ params }: { params: Promise<{ id: string }> }) {
  const eventId = Number((await params).id);
  if (!Number.isInteger(eventId)) notFound();

  const auth = await checkEventAdminAuth(eventId, undefined, "COMMUNICATIONS");
  if (!auth.authorized) {
    if (auth.error === "Event not found") notFound();
    redirect(`/login?callbackUrl=/admin/events/${eventId}/communications`);
  }

  const event = await prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { name: true, products: { select: { id: true, name: true, type: true }, orderBy: { order: "asc" } } },
  });

  return (
    <Box sx={{ py: 4 }}>
      <CommunicationCenter eventId={eventId} eventName={event.name} products={event.products} canWrite={Boolean(auth.canWrite)} />
    </Box>
  );
}
