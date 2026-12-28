"use client";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/auth/client";
import InstallHint from "./InstallHint";

/**
 * Pages for looking around. Forms, payments, the sign-in and the organizer pages stay free of the hint.
 * The companion places the hint itself, above its navigation.
 */
const PAGES = [/^\/$/, /^\/events$/, /^\/events\/[^/]+$/, /^\/profile$/, /^\/tickets$/];

/** On every page: shows the install hint to signed-in visitors, also to those without an upcoming event. */
export default function SiteInstallHint() {
  const pathname = usePathname();
  const { data } = useSession();
  return data?.user && PAGES.some(page => page.test(pathname)) ? <InstallHint /> : null;
}
