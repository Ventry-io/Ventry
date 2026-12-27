// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { calibrateStride, createStepCounter, findIndoorRoute, indoorPosition, indoorRemaining, STRIDE_METERS, type Maneuver, type Spot } from "@/lib/events/indoor";
import { type GpsReference, gpsProgress } from "@/lib/events/gps";
import { formatGuidance } from "@/lib/events/navigation";
import type { IndoorLocation, VenueMap } from "@/types/schemas/event/venue-map";
import { requestSensor, speak, useWakeLock } from "./device";

/** `accuracy` in meters is set if GPS found the position. */
export type Here = Spot & { name: string; accuracy?: number };

/** Announced this far before a turn. */
const NEAR_METERS = 5;

const announcement = ({ meters, instruction }: Maneuver) =>
  meters > 10 ? `In ${formatGuidance(meters).replace(/ m$/, " meters")}: ${instruction}` : instruction;

/**
 * Navigation inside a building, where GPS is weak. The visitor confirms every turn; in between, the phone counts
 * steps. A route exists only while `allowed`, which the presence check decides. With GPS points on the map, exact
 * enough GPS positions correct the progress. All of it stays in the browser.
 */
export function useIndoorNavigation(map: VenueMap, destination: IndoorLocation | null, here: Here | null, setHere: (here: Here) => void, allowed: boolean, gps: GpsReference | null) {
  const [stepFree, setStepFree] = useState(false);
  const [phase, setPhase] = useState<"off" | "preview" | "navigating">("off");
  const [done, setDone] = useState(0);
  const [walked, setWalked] = useState(0);
  const [voice, setVoice] = useState(false);
  /** Kept for the whole visit to the map, so the dot gets more exact with every confirmed turn. */
  const stride = useRef(STRIDE_METERS);
  /** Steps since the last confirmed turn, including those after the dot has reached the next one. */
  const steps = useRef(0);
  /** Where on the current part of the route those steps began. */
  const countedFrom = useRef(0);

  const route = useMemo(() => allowed && phase !== "off" && here && destination ? findIndoorRoute(map, here, destination, stepFree) : null, [allowed, phase, here, destination, map, stepFree]);
  const navigating = phase === "navigating" && !!route;
  const arrived = navigating && done >= route.maneuvers.length;
  const maneuver = navigating ? route.maneuvers[done] ?? null : null;

  const goTo = (index: number, from = 0) => {
    setDone(index);
    setWalked(from);
    steps.current = 0;
    countedFrom.current = from;
    const next = route?.maneuvers[index];
    if (voice) speak(next ? announcement({ ...next, meters: next.meters - from }) : "You have arrived.");
  };

  const walkTo = (next: number) => {
    if (!maneuver) return;
    setWalked(next);
    const near = maneuver.meters - NEAR_METERS;
    if (walked >= near || next < near) return;
    navigator.vibrate?.(200);
    if (voice) speak(maneuver.instruction);
  };
  const onStep = useEffectEvent(() => {
    if (!maneuver) return;
    steps.current++;
    // Never past the turn: counted steps are only an estimate, the visitor confirms the turn.
    walkTo(Math.min(walked + stride.current, maneuver.meters));
  });
  const onFix = useEffectEvent(({ coords }: GeolocationPosition) => {
    const spot = maneuver && gps?.locate({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }, maneuver.floorId);
    const progress = route && spot ? gpsProgress(route, done, walked, spot) : null;
    if (!progress) return;
    if (progress.done === done) return walkTo(progress.walked);
    navigator.vibrate?.(200);
    goTo(progress.done, progress.walked);
  });
  const counting = navigating && !arrived;
  useEffect(() => {
    if (!counting) return;
    const count = createStepCounter();
    const onMotion = ({ accelerationIncludingGravity: force, timeStamp }: DeviceMotionEvent) => {
      if (force && force.x !== null && force.y !== null && force.z !== null && count(Math.hypot(force.x, force.y, force.z), timeStamp)) onStep();
    };
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [counting]);

  const locating = counting && !!gps;
  useEffect(() => {
    if (!locating || !navigator.geolocation) return;
    // Without GPS, the counted steps and the buttons still work.
    const watch = navigator.geolocation.watchPosition(fix => onFix(fix), () => {}, { enableHighAccuracy: true, maximumAge: 1_000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [locating]);

  useWakeLock(counting);
  // Also stops an announcement when the visitor leaves the venue.
  useEffect(() => () => window.speechSynthesis?.cancel(), [allowed]);

  const reset = () => {
    steps.current = 0;
    countedFrom.current = 0;
    setDone(0);
    setWalked(0);
  };
  return {
    here, stepFree, setStepFree, phase, route, navigating, arrived, maneuver, done, walked, voice,
    position: useMemo(() => navigating ? indoorPosition(route, done, walked) : null, [navigating, route, done, walked]),
    rest: route && indoorRemaining(route, done, walked),
    /** During navigation, the route starts again from the new spot. */
    setHere: (spot: Here) => {
      setHere(spot);
      reset();
    },
    preview: () => {
      reset();
      setPhase("preview");
    },
    start: () => {
      requestSensor("DeviceMotionEvent");
      reset();
      setPhase("navigating");
      if (voice && route) speak(announcement(route.maneuvers[0]));
    },
    next: () => {
      if (maneuver) stride.current = calibrateStride(stride.current, maneuver.meters - countedFrom.current, steps.current);
      goTo(done + 1);
    },
    back: () => goTo(Math.max(0, done - 1)),
    end: () => {
      window.speechSynthesis?.cancel();
      if (arrived && destination) setHere(destination);
      setPhase("off");
      reset();
    },
    toggleVoice: () => {
      setVoice(!voice);
      // Speaking inside the tap also unlocks later announcements on iOS.
      if (voice) window.speechSynthesis?.cancel();
      else speak(maneuver ? announcement(maneuver) : "Voice guidance on");
    },
  };
}
