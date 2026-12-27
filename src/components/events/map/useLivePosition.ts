// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { compassHeading, type Point } from "@/lib/events/navigation";
import { requestSensor } from "./device";

/** `time` is when the fix was taken, in epoch milliseconds. */
export type UserPosition = Point & { accuracy: number; time: number };

/** Position and direction of the phone for the street map. The position never leaves the browser. */
export function useLivePosition() {
  const [tracking, setTracking] = useState(false);
  const [position, setPosition] = useState<UserPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const course = useRef<number | null>(null);
  const compass = useRef<number | null>(null);

  const stop = () => {
    setTracking(false);
    setPosition(null);
  };
  const onFix = useEffectEvent(({ coords, timestamp }: GeolocationPosition) => {
    // The GPS course is only meaningful in motion; standing still, the compass is right.
    course.current = (coords.speed ?? 0) > 1 && coords.heading !== null && !Number.isNaN(coords.heading) ? coords.heading : null;
    setError(null);
    setPosition({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, time: timestamp });
  });
  const onFailure = useEffectEvent((failure: GeolocationPositionError) => {
    if (failure.code === failure.PERMISSION_DENIED) {
      stop();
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

  return {
    tracking, position, error,
    /** Read on every animation frame, so compass changes do not re-render. */
    getHeading: () => course.current ?? compass.current,
    start: () => {
      setError(null);
      if (!navigator.geolocation) {
        setError("This browser cannot share your position.");
        return false;
      }
      requestSensor("DeviceOrientationEvent");
      setTracking(true);
      return true;
    },
    stop,
  };
}
