import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { ApplicationError, dashboard } from "@/lib/applications/engine";
import Applications from "./Applications";

type Props = {
  params: Promise<{ id: string }>;
};
export default function Page(props: Props) {
  return (
    <Suspense fallback="Loading applications…">
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: Props) {
  const eventId = Number((await params).id);
  if (!Number.isSafeInteger(eventId) || eventId < 1 || eventId > 2147483647) notFound();
  const session = await getSession();
  if (!session?.user.id) redirect(`/login?callbackUrl=${encodeURIComponent(`/events/${eventId}/applications`)}`);
  const data = await dashboard(eventId, session.user.id, "applicant").catch((error) => {
    if (error instanceof ApplicationError && error.status === 404) notFound();
    throw error;
  });
  return <Applications data={data} />;
}
