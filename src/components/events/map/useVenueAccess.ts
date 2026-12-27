// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome 2.2 does not know useEffectEvent; ESLint checks these hooks
"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { MapSession } from "@/lib/events/map-sessions";
import { hasNavigation, type PresenceArea, presenceArea, presenceOf } from "@/lib/events/presence";
import type { VenueMap } from "@/types/schemas/event/venue-map";

/** A route may be shown only while this is "inside". */
export type AccessState = "idle" | "checking" | "inside" | "outside" | "unclear" | "invalid" | "denied" | "unavailable" | "timeout" | "stale" | "no-navigation"
  /** The visitor is in the venue, but nothing is left to navigate, so the position is no longer watched. */
  | "released";
export type VenueAccess = { state: AccessState; start: () => void; stop: () => void; release: () => void };

type Published = { map: VenueMap; sessions: MapSession[] };

/** Older positions say nothing about where the visitor is now. */
export const MAX_FIX_AGE = 30_000;
/** The first positions are often coarse. This long, a better one may follow. */
export const SETTLE_MS = 6_000;
/** Includes the time that the visitor needs to allow the location. */
const CHECK_MS = 60_000;
const REQUERY_MS = 12_000;
const LOAD_MS = 5_000;
export const RELOAD_MS = 60_000;
const OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 };

/**
 * Checks that the visitor is in the venue before and while a route is shown. The position is compared with the boundary
 * in the browser. It is neither stored nor sent anywhere. Every start also loads the published map and program again.
 */
export function useVenueAccess(eventId: number, map: VenueMap, sessions: MapSession[]): Published & { access: VenueAccess } {
  const [state, setState] = useState<AccessState>("idle");
  /** Newer than the page itself. A reloaded page brings a new `base` and wins. */
  const [loaded, setLoaded] = useState<Published & { base: VenueMap } | null>(null);
  const published: Published = loaded?.base === map ? loaded : { map, sessions };
  /** Ends the current check with everything that belongs to it. Late results of an ended one are ignored. */
  const running = useRef<(() => void) | null>(null);

  const cancel = () => {
    running.current?.();
    running.current = null;
  };

  const start = () => {
    cancel();
    setState("checking");
    const ended = new AbortController();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let known = published;
    let watch: number | null = null;
    let round = 0;
    const after = (ms: number, run: () => void) => {
      const timer = setTimeout(() => { timers.delete(timer); run(); }, ms);
      timers.add(timer);
      return timer;
    };
    const forget = (timer: ReturnType<typeof setTimeout> | undefined) => {
      clearTimeout(timer);
      if (timer !== undefined) timers.delete(timer);
    };
    running.current = () => {
      ended.abort();
      for (const timer of timers) clearTimeout(timer);
      if (watch !== null) navigator.geolocation.clearWatch(watch);
    };
    const end = (result: AccessState) => {
      if (ended.signal.aborted) return;
      cancel();
      setState(result);
    };

    /** Without a connection, the map from the page still works. Returns false if the event is gone. */
    const load = async () => {
      try {
        const response = await fetch(`/api/event/${eventId}/venue-map`, { cache: "no-cache", signal: AbortSignal.any([ended.signal, AbortSignal.timeout(LOAD_MS)]) });
        if (response.status === 404) return false;
        if (!response.ok) return true;
        const fresh = await response.json() as Published;
        if (ended.signal.aborted) return true;
        if (JSON.stringify([fresh.map, fresh.sessions]) !== JSON.stringify([known.map, known.sessions])) {
          known = { map: fresh.map, sessions: fresh.sessions };
          setLoaded({ base: map, ...known });
        }
      } catch { /* Offline or slow. */ }
      return true;
    };

    const locate = (area: PresenceArea) => {
      if (!navigator.geolocation) return end("unavailable");
      /** A changed boundary starts a new round, so answers of the old one no longer count. */
      const current = ++round;
      const isOver = () => ended.signal.aborted || current !== round;
      let inside = false;
      let newest = 0;
      let undecided: AccessState = "timeout";
      let settling: ReturnType<typeof setTimeout> | undefined;
      let freshness: ReturnType<typeof setTimeout> | undefined;
      const checking = after(CHECK_MS, () => end(undecided));

      const onFix = ({ coords, timestamp }: GeolocationPosition) => {
        if (isOver() || timestamp < newest) return;
        if (Date.now() - timestamp > MAX_FIX_AGE) {
          if (!inside) undecided = "stale";
          return;
        }
        newest = timestamp;
        const result = presenceOf(area, { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy });
        if (result === "inside") {
          inside = true;
          forget(checking);
          forget(settling);
          forget(freshness);
          // A phone that lies still may report nothing, so it is asked once more before the route goes away.
          freshness = after(MAX_FIX_AGE, () => {
            freshness = after(REQUERY_MS, () => end("stale"));
            navigator.geolocation.getCurrentPosition(onFix, onFailure, { ...OPTIONS, timeout: REQUERY_MS });
          });
          return setState("inside");
        }
        if (inside || result === "outside") return end(result);
        undecided = result;
        settling ??= after(SETTLE_MS, () => end(undecided));
      };
      const onFailure = ({ code }: GeolocationPositionError) => {
        if (isOver()) return;
        if (code === 1) return end("denied");
        if (code === 2) return end("unavailable");
        // While a route is shown, the timer above decides how long the last position counts.
        if (!inside) end(undecided);
      };
      watch = navigator.geolocation.watchPosition(onFix, onFailure, OPTIONS);
      // A browser may answer at once, and that answer may already have ended the check.
      if (ended.signal.aborted) navigator.geolocation.clearWatch(watch);
    };

    const keepFresh = () => after(RELOAD_MS, async () => {
      const boundary = JSON.stringify(known.map.boundary);
      const exists = await load();
      if (ended.signal.aborted) return;
      if (!exists || !hasNavigation(known.map)) return end("no-navigation");
      const area = presenceArea(known.map.boundary);
      if (area && JSON.stringify(known.map.boundary) !== boundary) {
        // The old answer was about another boundary.
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        if (watch !== null) navigator.geolocation.clearWatch(watch);
        setState("checking");
        locate(area);
      }
      if (!ended.signal.aborted) keepFresh();
    });

    void load().then(exists => {
      if (ended.signal.aborted) return;
      const area = exists && hasNavigation(known.map) ? presenceArea(known.map.boundary) : null;
      if (!area) return end("no-navigation");
      keepFresh();
      locate(area);
    });
  };

  // Another venue or a reloaded page: nothing of the old check may survive.
  useEffect(() => () => {
    running.current?.();
    running.current = null;
    setState("idle");
  }, [eventId, map]);

  const onVisible = useEffectEvent(() => {
    // Whatever was measured before the tab was hidden no longer counts.
    if (document.visibilityState === "visible" && running.current) start();
  });
  useEffect(() => {
    const listener = () => onVisible();
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  }, []);

  return {
    map: published.map, sessions: published.sessions,
    access: {
      state, start,
      stop: () => { cancel(); setState("idle"); },
      release: () => { cancel(); setState("released"); },
    },
  };
}
