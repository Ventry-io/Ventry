"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/auth/client";
import type { CompanionBundle, CompanionEventList } from "@/lib/companion/contract";
import { isStandalone } from "@/lib/companion/device";
import { bundleKey, EVENTS_KEY, readMeta, readStored } from "@/lib/companion/store";
import { defaultEvent } from "@/lib/companion/view";
import Navigation, { TABS, tabsOf } from "./Navigation";

/** The tabs of the event that the companion opens, as stored on this device. */
async function storedTabs(userId: string) {
  if ((await readMeta()).owner !== userId) return TABS;
  const list = await readStored<CompanionEventList>(EVENTS_KEY);
  const event = list && defaultEvent(list.events, Date.now());
  const bundle = event && await readStored<CompanionBundle>(bundleKey(event.id));
  return bundle ? tabsOf(bundle.event) : TABS;
}

const never = () => () => undefined;

/** Keeps the navigation of the companion on all other pages of the installed app. In a browser tab, only the companion has it. */
export default function SiteNavigation() {
  const pathname = usePathname();
  const installed = useSyncExternalStore(never, isStandalone, () => false);
  const { data } = useSession();
  const userId = data?.user?.id;
  const visible = installed && !!userId && pathname !== "/companion";
  const [tabs, setTabs] = useState(TABS);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    storedTabs(userId).then(found => { if (active) setTabs(found); }).catch(() => undefined);
    return () => { active = false; };
  }, [visible, userId]);

  return visible ? <Navigation tabs={tabs} eventId={null} screen={null} page="/companion" /> : null;
}
