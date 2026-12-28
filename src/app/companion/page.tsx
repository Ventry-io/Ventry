import type { Metadata, Viewport } from "next";
import CompanionApp from "@/components/companion/CompanionApp";
import { BRAND_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Companion",
  description: "Your ticket, schedule and venue map for the events you attend.",
  appleWebApp: { capable: true, title: BRAND_NAME, statusBarStyle: "default" },
};
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#fbfaf7" }, { media: "(prefers-color-scheme: dark)", color: "#141318" }],
};

/** The same for everybody, because the service worker stores this page. All personal data comes from the API. */
export default function CompanionPage() {
  return <CompanionApp />;
}
