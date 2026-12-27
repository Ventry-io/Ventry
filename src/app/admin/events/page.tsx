import { prisma } from "@/lib/prisma/prisma";
import EventList, { type EventListItem } from "@/components/admin/events/EventList";
import { checkAdminAuth, adminEventFilter } from "@/lib/auth/admin";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import PageLoadingState from "@/components/common/PageLoadingState";

type Props = { searchParams: Promise<{ orgFilter?: string }> };

export default function AdminEventsPage({ searchParams }: Props) {
    return (
        <Suspense fallback={<PageLoadingState />}>
            <AdminEventsPageContent searchParams={searchParams} />
        </Suspense>
    );
}

async function AdminEventsPageContent({ searchParams }: Props) {
    const { orgFilter } = await searchParams;
    const authResult = await checkAdminAuth();
    
    if (!authResult.authorized) {
        if (authResult.error === "Not authenticated") {
            redirect("/login?callbackUrl=/admin/events");
        }
        // Use a simple error display or redirect
        return (
            <div style={{ padding: '20px', color: 'red' }}>
                {authResult.error || "Access Denied"}
            </div>
        );
    }

    if (!authResult.adminId) {
        return <div style={{ padding: '20px', color: 'red' }}>Admin profile incomplete.</div>;
    }

    const eventFilter = await adminEventFilter(authResult.adminId, orgFilter);
    const events = await prisma.event.findMany({
        where: eventFilter,
        select: {
            id: true,
            name: true,
            startDate: true,
            status: true,
            organizationId: true,
            _count: { select: { registrations: true } }
        },
        orderBy: { startDate: 'desc' }
    });

    // Transform data for the client component (serialize Dates)
    const serializedEvents: EventListItem[] = events.map(event => ({ ...event, startDate: event.startDate.toISOString() }));

    return <EventList initialEvents={serializedEvents} />;
}
