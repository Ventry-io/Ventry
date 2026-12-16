import { notFound, redirect } from "next/navigation";
import EventCrewRoster from "@/components/admin/event/EventCrewRoster";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { prisma } from "@/lib/prisma/prisma";

export default async function AdminEventCrewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const eventId = Number((await params).id);
  if (Number.isNaN(eventId)) notFound();

  const authResult = await checkEventAdminAuth(eventId);
  if (!authResult.authorized) {
    redirect("/login?callbackUrl=/admin/events");
  }

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, name: true, organizationId: true },
  });
  if (!event) notFound();
  if (!event.organizationId) notFound();

  return <EventCrewRoster eventId={event.id} eventName={event.name} orgId={event.organizationId} />;
}
