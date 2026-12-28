import type { Metadata } from "next";
import InstallPage from "@/components/companion/InstallPage";

export const metadata: Metadata = {
  title: "Install the companion",
  description: "Your ticket, schedule and venue map on your phone, also without a connection.",
};

export default function CompanionInstallPage() {
  return <InstallPage />;
}
