"use client";
import { BottomNavigation, BottomNavigationAction, Paper } from "@mui/material";
import { CalendarMonth, ConfirmationNumber, Forum, Home, Map as MapIcon } from "@mui/icons-material";
import type { CompanionBundle } from "@/lib/companion/contract";
import { type Screen, screenHash } from "@/lib/companion/view";

type Tab = { screen: Screen; label: string; icon: React.ReactNode };
/** The tabs that need no event. */
export const TABS: Tab[] = [
  { screen: "home", label: "Home", icon: <Home /> },
  { screen: "ticket", label: "Ticket", icon: <ConfirmationNumber /> },
  { screen: "schedule", label: "Schedule", icon: <CalendarMonth /> },
];
export const tabsOf = ({ hasMap, community }: CompanionBundle["event"]): Tab[] => [
  ...TABS,
  ...(hasMap ? [{ screen: "map" as const, label: "Map", icon: <MapIcon /> }] : []),
  ...(community ? [{ screen: "community" as const, label: "Community", icon: <Forum /> }] : []),
];

/** `page` is the address of the companion on other pages. Plain links, so the service worker can answer them offline. */
export default function Navigation({ tabs, eventId, screen, page = "" }: { tabs: Tab[]; eventId: number | null; screen: Screen | null; page?: string }) {
  return <Paper component="nav" aria-label="Companion" elevation={3} square sx={{ position: "sticky", bottom: 0, zIndex: "appBar", pb: "env(safe-area-inset-bottom)" }}>
    <BottomNavigation showLabels value={screen} sx={{ height: 64, maxWidth: 720, mx: "auto" }}>
      {tabs.map(tab => <BottomNavigationAction key={tab.screen} value={tab.screen} label={tab.label} icon={tab.icon} href={page + screenHash(eventId, tab.screen)} aria-current={tab.screen === screen ? "page" : undefined}
        sx={{ minWidth: 0, px: 0.5, "& .MuiBottomNavigationAction-label": { fontSize: "0.8125rem", "&.Mui-selected": { fontSize: "0.8125rem" } } }} />)}
    </BottomNavigation>
  </Paper>;
}
