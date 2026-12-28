"use client";
import { useEffect } from "react";
import { useSession } from "@/lib/auth/client";
import { forgetDevice } from "@/lib/companion/device";
// The browser offers the installation once, soon after the page loads. This component is on every page, so it is never missed.
import "@/lib/companion/install";
import { readMeta } from "@/lib/companion/store";

/** On every page: deletes offline data that does not belong to the signed-in account, for example after its session ended. */
export default function CompanionGuard() {
  const { data, isPending, error } = useSession();
  const userId = data?.user?.id ?? null;
  // Without an answer from the server, nobody knows who is signed in. Then the ticket has to stay usable.
  const known = !isPending && !error;
  useEffect(() => {
    if (!known || !navigator.onLine || !("indexedDB" in window)) return;
    readMeta()
      .then(({ owner }) => owner && owner !== userId ? forgetDevice() : undefined)
      .catch(() => undefined);
  }, [known, userId]);
  return null;
}
