import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { dashboard } from "@/lib/applications/engine";
import Applications from "@/app/events/[id]/applications/Applications";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ type?: string; status?: string; page?: string }>;
};

export default function Page(props: Props) {
  return (
    <Suspense fallback="Loading application forms…">
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: Props) {
  const eventId = Number((await params).id);
  if (!Number.isSafeInteger(eventId) || eventId < 1 || eventId > 2147483647) notFound();
  const auth = await checkEventAdminAuth(eventId);
  if (!auth.authorized || !auth.user) {
    if (auth.error === "Not authenticated") redirect(`/login?callbackUrl=/admin/events/${eventId}/applications`);
    notFound();
  }
  const { type, status, page } = await searchParams;
  const index = Number(page);
  const data = await dashboard(
    eventId,
    auth.user.id,
    "admin",
    type,
    status,
    Number.isInteger(index) && index > 0 && index <= 100000 ? index : 0,
  );
  return <Applications data={data} />;
}
