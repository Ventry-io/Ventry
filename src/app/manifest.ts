import type { MetadataRoute } from "next";
import { BRAND_NAME } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/companion",
    name: `${BRAND_NAME} companion`,
    short_name: BRAND_NAME,
    description: "Your ticket, schedule and venue map for the events you attend.",
    start_url: "/companion",
    // The whole site, so links to the event page and to the sign-in stay in the installed app.
    scope: "/",
    display: "standalone",
    background_color: "#fbfaf7",
    theme_color: "#0b7a7c",
    icons: [
      { src: "/companion/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/companion/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/companion/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
