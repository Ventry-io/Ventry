import type { CompanionBundle, CompanionEventList } from "./contract";
import { KEEP_AFTER_END_MS, KEEP_UNSYNCED_MS } from "./retention";

/**
 * What the device keeps for offline use: tickets, saved sessions and maps of one account. Another account, a sign-out
 * or an ended session deletes everything.
 */
const DB = "ventry-companion";
const STORE = "data";
const META = "meta";
/** Tells every open companion that data is gone. */
export const CLEARED_CHANNEL = "ventry-companion-cleared";

export type Meta = {
  owner: string | null;
  /** Changes with every deletion, so an answer that was requested before it is not stored after it. */
  epoch: string;
};
const NO_META: Meta = { owner: null, epoch: "" };

export const EVENTS_KEY = "events";
export const bundleKey = (eventId: number) => `bundle:${eventId}`;
export const mapKey = (eventId: number) => `map:${eventId}`;
/** Saved and removed sessions that the server does not know yet. */
export const pendingKey = (eventId: number) => `pending:${eventId}`;

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await done(open);
  try {
    const transaction = db.transaction(STORE, mode);
    const finished = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    // The transaction reports a failed request as well.
    finished.catch(() => undefined);
    const result = await work(transaction.objectStore(STORE));
    await finished;
    return result;
  } finally {
    db.close();
  }
}

export const readMeta = () => withStore("readonly", async store => (await done<Meta | undefined>(store.get(META))) ?? NO_META);
export const readStored = <T>(key: string) => withStore("readonly", store => done<T | undefined>(store.get(key)));

/** Stores nothing and returns false if the data was deleted since `epoch`, or belongs to another account. */
export const writeStored = (epoch: string, userId: string, key: string, value: unknown) => withStore("readwrite", async store => {
  const meta = (await done<Meta | undefined>(store.get(META))) ?? NO_META;
  if (meta.epoch !== epoch || (meta.owner && meta.owner !== userId)) return false;
  await done(store.put({ ...meta, owner: userId } satisfies Meta, META));
  if (value === undefined) await done(store.delete(key));
  else await done(store.put(value, key));
  return true;
});

export async function clearStored() {
  const hadOwner = await withStore("readwrite", async store => {
    const meta = await done<Meta | undefined>(store.get(META));
    await done(store.clear());
    await done(store.put({ owner: null, epoch: crypto.randomUUID() } satisfies Meta, META));
    return !!meta?.owner;
  });
  if (!hadOwner || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CLEARED_CHANNEL);
  channel.postMessage(null);
  channel.close();
}

const isExpired = (endDate: string, syncedAt: string, now: number) =>
  Date.parse(endDate) + KEEP_AFTER_END_MS < now || Date.parse(syncedAt) + KEEP_UNSYNCED_MS < now;

/** Deletes events whose time on the device is over. */
export const pruneStored = (now = Date.now()) => withStore("readwrite", async store => {
  const keys = await done(store.getAllKeys(IDBKeyRange.bound("bundle:", "bundle:\uffff")));
  for (const key of keys) {
    const { event, syncedAt } = await done<CompanionBundle>(store.get(key));
    if (!isExpired(event.endDate, syncedAt, now)) continue;
    const id = Number(String(key).split(":")[1]);
    for (const old of [bundleKey(id), mapKey(id), pendingKey(id)]) await done(store.delete(old));
  }
  const list = await done<CompanionEventList | undefined>(store.get(EVENTS_KEY));
  if (list) await done(store.put({ ...list, events: list.events.filter(({ endDate }) => !isExpired(endDate, list.syncedAt, now)) }, EVENTS_KEY));
});
