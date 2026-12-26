"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { Box, IconButton, Stack } from "@mui/material";
import { Elevator, Flag, Stairs, Straight, TurnLeft, TurnRight, UTurnLeft } from "@mui/icons-material";

export type MapSession = { key: string; title: string; time: string; locationId: string };

const STEP_ICONS = { straight: Straight, left: TurnLeft, right: TurnRight, uturn: UTurnLeft, up: Stairs, down: Stairs, elevator: Elevator, arrive: Flag };
export type StepDirection = keyof typeof STEP_ICONS;

export function StepIcon({ direction, size }: { direction: StepDirection; size: number }) {
  const Icon = STEP_ICONS[direction];
  return <Icon sx={{ fontSize: size, flexShrink: 0 }} />;
}

export function RoundButton({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return <IconButton aria-label={label} aria-pressed={pressed} onClick={onClick} sx={{ width: 48, height: 48, bgcolor: "#fff", color: pressed ? "#1a73e8" : "#444", boxShadow: 3, "&:hover": { bgcolor: "#eee" } }}>
    {children}
  </IconButton>;
}

export function MapBanner({ color = "#0b5d3b", children }: { color?: string; children: ReactNode }) {
  return <Box role="status" sx={{ position: "absolute", zIndex: 4, top: "max(8px, env(safe-area-inset-top))", left: 8, right: 8, maxWidth: 560, mx: "auto", p: 2, borderRadius: 3, bgcolor: color, color: "#fff", boxShadow: 6, display: "flex", alignItems: "center", gap: 2 }}>
    {children}
  </Box>;
}

/** The map with its buttons and the sheet below, in the page or full screen. `children` is the map. */
export default function MapShell({ fullscreen, onLeaveFullscreen, buttons, sheet, children }: {
  fullscreen: boolean; onLeaveFullscreen: () => void; buttons: ReactNode; sheet: ReactNode; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  // A native dialog moves to the browser's top layer without re-mounting, so the map keeps its state and tiles.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (element.open) element.close();
    if (!fullscreen) {
      element.open = true;
      return;
    }
    element.showModal();
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = overflow; };
  }, [fullscreen]);

  return <Box component="dialog" ref={dialog} aria-label="Venue map"
    // Escape and the Android back button.
    onCancel={(event: React.SyntheticEvent) => { event.preventDefault(); onLeaveFullscreen(); }}
    // Fires late: after our own close() the dialog is open again already.
    onClose={() => { if (!dialog.current?.open) onLeaveFullscreen(); }}
    sx={{
      position: "relative", display: "flex", flexDirection: "column", width: "100%", maxWidth: "none", m: 0, p: 0, border: 0,
      bgcolor: "background.default", color: "text.primary", overflow: "hidden",
      ...(fullscreen ? { position: "fixed", inset: 0, height: "100dvh", maxHeight: "none" } : { borderRadius: 3, boxShadow: 2 }),
    }}>
    <Box sx={{ position: "relative", display: "flex", ...(fullscreen ? { flex: 1, minHeight: 0 } : { height: "min(62svh, 560px)" }) }}>
      {children}
      <Stack spacing={1.5} sx={{ position: "absolute", zIndex: 3, right: 10, bottom: 16 }}>{buttons}</Stack>
    </Box>
    {sheet && <Box sx={{ flexShrink: 0, maxHeight: fullscreen ? "45dvh" : undefined, overflowY: "auto", pb: fullscreen ? "env(safe-area-inset-bottom)" : 0 }}>{sheet}</Box>}
  </Box>;
}
