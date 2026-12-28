// biome-ignore-all lint/correctness/useExhaustiveDependencies: Biome does not know useEffectEvent; ESLint checks these hooks
"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CompanionBundle, CompanionEvent, CompanionEventList, CompanionMap } from "@/lib/companion/contract";
import { forgetDevice } from "@/lib/companion/device";
import { bundleKey, CLEARED_CHANNEL, EVENTS_KEY, mapKey, pendingKey, pruneStored, readMeta, readStored, writeStored } from "@/lib/companion/store";
import { defaultEvent, type Pending } from "@/lib/companion/view";

const API = "/api/companion/v1";
const REFRESH_MS = 60_000;
const TIMEOUT_MS = 15_000;

type View = {
  status: "loading" | "ready" | "signed-out" | "failed";
  events: CompanionEvent[];
  /** Null while loading, or without a registration for the chosen event. */
  bundle: CompanionBundle | null;
  map: CompanionMap | null;
  pending: Pending;
  /** The last try to load failed, so everything here may be old. */
  stale: boolean;
};
const START: View = { status: "loading", events: [], bundle: null, map: null, pending: {}, stale: false };

class SignedOut extends Error {}
/** The data on the device was deleted while a request ran. */
class Outdated extends Error {}

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 401) throw new SignedOut();
  return response;
}
async function load<T>(path: string): Promise<T | null> {
  const response = await request(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json() as Promise<T>;
}

/** The storage can be missing or full, for example in a private window. The companion then works online only. */
const quietly = async <T,>(work: Promise<T>, fallback: T) => work.catch(error => {
  console.warn("Companion storage failed:", error);
  return fallback;
});

/** Shows what is on the device right away, then loads the current state and keeps it for offline use. */
export function useCompanion(chosenId: number | null) {
  const [view, setView] = useState(START);
  /** Only the newest run may change the screen. */
  const run = useRef(0);
  const pending = useRef<{ eventId: number; keys: Pending } | null>(null);
  const flushing = useRef<Promise<void>>(Promise.resolve());

  const refresh = useEffectEvent(async (fromDevice: boolean) => {
    const id = ++run.current;
    const current = () => id === run.current;
    const show = (change: Partial<View>) => { if (current()) setView(view => ({ ...view, ...change })); };
    const now = Date.now();

    if (fromDevice) {
      await quietly(pruneStored(now), undefined);
      const list = await quietly(readStored<CompanionEventList>(EVENTS_KEY), undefined);
      const eventId = chosenId ?? (list && defaultEvent(list.events, now)?.id);
      if (!current()) return;
      const [bundle, map, keys] = eventId ? await quietly(Promise.all([
        readStored<CompanionBundle>(bundleKey(eventId)), readStored<CompanionMap>(mapKey(eventId)), readStored<Pending>(pendingKey(eventId)),
      ]), [undefined, undefined, undefined]) : [];
      if (!current()) return;
      // A tap that came while this was reading is newer than the device.
      if (eventId && pending.current?.eventId !== eventId) pending.current = { eventId, keys: keys ?? {} };
      if (list) show({ status: bundle || !eventId ? "ready" : "loading", events: list.events, bundle: bundle ?? null, map: map ?? null, pending: { ...pending.current?.keys } });
    }

    try {
      let { epoch, owner } = await quietly(readMeta(), { epoch: "", owner: null });
      const list = await load<CompanionEventList>(`${API}/events`);
      if (!list) throw new Error("No companion API");
      if (owner && owner !== list.userId) {
        // Somebody else signed in on this device.
        pending.current = null;
        show(START);
        await forgetDevice();
        ({ epoch, owner } = await quietly(readMeta(), { epoch: "", owner: null }));
      }
      const keep = async (key: string, value: unknown) => {
        if (!await quietly(writeStored(epoch, list.userId, key, value), true)) throw new Outdated();
      };
      if (!current()) return;
      const eventId = chosenId ?? defaultEvent(list.events, now)?.id ?? null;
      await keep(EVENTS_KEY, list);
      if (!eventId) return show({ status: "ready", events: list.events, bundle: null, map: null, pending: {}, stale: false });

      if (pending.current?.eventId !== eventId) pending.current = { eventId, keys: {} };
      const queue = pending.current;
      const sent = await flush(eventId, queue.keys);
      if (sent) await keep(pendingKey(eventId), queue.keys);
      const bundle = await load<CompanionBundle>(`${API}/events/${eventId}`);
      if (bundle && bundle.userId !== list.userId) throw new Outdated();
      if (!current()) return;
      await keep(bundleKey(eventId), bundle ?? undefined);
      show({ status: "ready", events: list.events, bundle, pending: { ...queue.keys }, stale: false });
      // A cancelled event has no public map any more.
      const map = bundle?.event.hasMap ? await load<CompanionMap>(`/api/event/${eventId}/venue-map`) : null;
      if (!current()) return;
      await keep(mapKey(eventId), map ?? undefined);
      show({ map });
    } catch (error) {
      if (!current()) return;
      if (error instanceof SignedOut) {
        pending.current = null;
        setView({ ...START, status: "signed-out" });
        await forgetDevice();
      } else if (error instanceof Outdated) {
        restart();
      } else {
        setView(view => ({ ...view, stale: true, status: view.status === "loading" ? "failed" : view.status }));
      }
    }
  });

  const onCleared = useEffectEvent(() => restart());

  /** Sends saved and removed sessions one after another. Entries leave `keys` once the server has decided. */
  const flush = (eventId: number, keys: Pending) => {
    let sent = false;
    const work = flushing.current.then(async () => {
      for (const [key, saved] of Object.entries(keys)) {
        const response = await request(`${API}/events/${eventId}/saved/${encodeURIComponent(key)}`, { method: saved ? "PUT" : "DELETE" });
        // Trying again later helps only if the server was busy.
        if (response.status === 429 || response.status >= 500) throw new Error(`Saving answered ${response.status}`);
        // The visitor may have changed their mind in the meantime.
        if (keys[key] === saved) delete keys[key];
        sent = true;
      }
    });
    flushing.current = work.catch(() => undefined);
    return work.then(() => sent);
  };

  /** Works offline. The server learns about it with the next refresh. */
  const setSaved = async (key: string, saved: boolean) => {
    const { bundle } = view;
    if (!bundle) return;
    const eventId = bundle.event.id;
    if (pending.current?.eventId !== eventId) pending.current = { eventId, keys: {} };
    const { keys } = pending.current;
    keys[key] = saved;
    setView(view => ({ ...view, pending: { ...keys } }));
    const meta = await quietly(readMeta(), null);
    if (meta?.owner === bundle.userId) await quietly(writeStored(meta.epoch, bundle.userId, pendingKey(eventId), { ...keys }), false);
    await refreshNow();
  };
  const [again, setAgain] = useState(0);
  const refreshNow = async () => setAgain(count => count + 1);

  /** Nothing on the screen may stay from before. The server says who is signed in now. */
  const restart = () => {
    run.current++;
    pending.current = null;
    setView(START);
    setAgain(count => count + 1);
  };

  useEffect(() => { void refresh(true); }, [chosenId]);
  useEffect(() => { if (again) void refresh(false); }, [again]);
  useEffect(() => {
    const update = () => { if (!document.hidden) void refresh(false); };
    const onMessage = ({ data }: MessageEvent) => { if (data?.type === "refresh") update(); };
    const timer = setInterval(update, REFRESH_MS);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("online", update);
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("online", update);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    // Somebody signed out or changed the account, in this tab or another one.
    const channel = new BroadcastChannel(CLEARED_CHANNEL);
    channel.onmessage = () => onCleared();
    return () => channel.close();
  }, []);

  return { ...view, setSaved, refresh: refreshNow };
}
