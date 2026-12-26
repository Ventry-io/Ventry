// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { distanceMeters } from "@/lib/events/distance";
import { compassHeading, directRoute, fetchWalkingRoute, formatGuidance, nextStep, progressOn, type Point, type WalkingRoute } from "@/lib/events/navigation";
import { requestSensor, speak, useWakeLock } from "./device";

/** `time` is when the fix was taken, in epoch milliseconds. */
export type UserPosition = Point & { accuracy: number; time: number };

const REROUTE_AFTER_MS = 10_000;
const ARRIVAL_METERS = 15;

/**
 * Live position, compass and walking route. The position is never stored or sent to our server;
 * only a requested route sends it, to the routing server.
 */
export function useLiveNavigation(destination: Point | null) {
  const [tracking, setTracking] = useState(false);
  const [position, setPosition] = useState<UserPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"off" | "preview" | "navigating">("off");
  const [route, setRoute] = useState<WalkingRoute | null>(null);
  const [routeFailed, setRouteFailed] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [voice, setVoice] = useState(false);
  const course = useRef<number | null>(null);
  const compass = useRef<number | null>(null);
  const request = useRef<AbortController | null>(null);
  const requestedAt = useRef(0);
  const strayed = useRef(0);
  const announced = useRef<string | null>(null);

  const loadRoute = async (from: Point, to: Point) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    requestedAt.current = Date.now();
    strayed.current = 0;
    try {
      const loaded = await fetchWalkingRoute(from, to, controller.signal);
      if (controller.signal.aborted) return;
      announced.current = null;
      setRoute(loaded);
      setRouteFailed(false);
    } catch (failure) {
      if (controller.signal.aborted) return;
      console.error("Walking route failed:", failure);
      // An older route still helps more than a straight line.
      setRoute(old => old ?? directRoute(from, to));
      setRouteFailed(true);
    } finally {
      if (request.current === controller) request.current = null;
    }
  };

  const announce = (key: string, text: string) => {
    if (announced.current === key) return;
    announced.current = key;
    if (voice) speak(text);
  };

  const advance = (fix: UserPosition) => {
    if (phase === "off" || !destination || arrived) return;
    if (!route) {
      if (!request.current) void loadRoute(fix, destination);
      return;
    }
    if (phase !== "navigating") return;
    if (distanceMeters(fix, destination) < Math.max(ARRIVAL_METERS, Math.min(fix.accuracy, 25))) {
      request.current?.abort();
      setArrived(true);
      announce("arrived", "You have arrived.");
      navigator.vibrate?.([200, 100, 200]);
      return;
    }
    const progress = progressOn(route, fix);
    strayed.current = progress.offRoute > Math.max(25, fix.accuracy * 1.5) ? strayed.current + 1 : 0;
    // Two fixes in a row, because a single GPS jump is not a wrong turn.
    if ((strayed.current >= 2 || routeFailed) && !request.current && Date.now() - requestedAt.current > REROUTE_AFTER_MS) {
      void loadRoute(fix, destination);
      return;
    }
    const step = nextStep(route, progress.along);
    if (step && step.at - progress.along < 35) announce(`${step.at}`, `In ${formatGuidance(step.at - progress.along).replace(/ m$/, " meters")}, ${step.instruction}`);
  };

  const onFix = useEffectEvent(({ coords, timestamp }: GeolocationPosition) => {
    const fix = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, time: timestamp };
    // The GPS course is only meaningful in motion; standing still, the compass is right.
    course.current = (coords.speed ?? 0) > 1 && coords.heading !== null && !Number.isNaN(coords.heading) ? coords.heading : null;
    setError(null);
    setPosition(fix);
    advance(fix);
  });
  const onFailure = useEffectEvent((failure: GeolocationPositionError) => {
    if (failure.code === failure.PERMISSION_DENIED) {
      stopTracking();
      setError("Location access is blocked. Allow it for this site in your browser settings, then try again.");
    } else setError("Your position is not available right now. GPS can be weak indoors.");
  });

  useEffect(() => {
    if (!tracking) return;
    const watch = navigator.geolocation.watchPosition(fix => onFix(fix), failure => onFailure(failure), { enableHighAccuracy: true, maximumAge: 1_000, timeout: 20_000 });
    const onOrientation = (event: Event) => {
      const { alpha, beta, gamma, absolute, webkitCompassHeading } = event as DeviceOrientationEvent & { webkitCompassHeading?: number };
      const angle = window.screen.orientation?.angle ?? 0;
      if (typeof webkitCompassHeading === "number") compass.current = (webkitCompassHeading + angle + 360) % 360;
      else if (absolute && alpha !== null && beta !== null && gamma !== null) compass.current = compassHeading(alpha, beta, gamma, angle);
    };
    const events = ["deviceorientationabsolute", "deviceorientation"];
    for (const name of events) window.addEventListener(name, onOrientation);
    return () => {
      navigator.geolocation.clearWatch(watch);
      for (const name of events) window.removeEventListener(name, onOrientation);
      course.current = null;
      compass.current = null;
    };
  }, [tracking]);

  useWakeLock(phase === "navigating" && !arrived);

  useEffect(() => () => {
    request.current?.abort();
    window.speechSynthesis?.cancel();
  }, []);

  const startTracking = () => {
    setError(null);
    if (!navigator.geolocation) {
      setError("This browser cannot share your position.");
      return false;
    }
    requestSensor("DeviceOrientationEvent");
    setTracking(true);
    return true;
  };
  const endRoute = () => {
    request.current?.abort();
    request.current = null;
    window.speechSynthesis?.cancel();
    setPhase("off");
    setRoute(null);
    setRouteFailed(false);
    setArrived(false);
  };
  function stopTracking() {
    endRoute();
    setTracking(false);
    setPosition(null);
  }

  const progress = useMemo(() => route && position ? progressOn(route, position) : null, [route, position]);

  return {
    tracking, position, error, phase, route, routeFailed, arrived, voice, progress,
    /** Read on every animation frame, so compass changes do not re-render. */
    getHeading: () => course.current ?? compass.current,
    startTracking, stopTracking, endRoute,
    showRoute: (to: Point) => {
      if (!startTracking()) return;
      endRoute();
      setPhase("preview");
      // Otherwise the first GPS fix loads it.
      if (position) void loadRoute(position, to);
    },
    startNavigation: () => {
      setPhase("navigating");
      if (voice && route?.steps[0]) speak(route.steps[0].instruction);
    },
    toggleVoice: () => {
      setVoice(!voice);
      // Speaking inside the tap also unlocks later announcements on iOS.
      if (voice) window.speechSynthesis?.cancel();
      else speak("Voice guidance on");
    },
  };
}
