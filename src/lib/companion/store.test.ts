import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetDevice } from "./device";
import { bundleKey, clearStored, EVENTS_KEY, mapKey, pendingKey, pruneStored, readMeta, readStored, writeStored } from "./store";

const DAY = 86_400_000;
const NOW = Date.parse("2027-05-10T12:00:00Z");
const bundle = (end: number, synced: number) => ({ syncedAt: new Date(synced).toISOString(), event: { endDate: new Date(end).toISOString() } });

beforeEach(async () => { await clearStored(); });

describe("companion store", () => {
  it("never mixes accounts", async () => {
    const { epoch } = await readMeta();
    expect(await writeStored(epoch, "ada", bundleKey(1), "ticket of ada")).toBe(true);
    expect(await writeStored(epoch, "bob", bundleKey(1), "ticket of bob")).toBe(false);
    expect(await readStored(bundleKey(1))).toBe("ticket of ada");
    expect((await readMeta()).owner).toBe("ada");
  });
  it("does not store an answer that was requested before the sign-out", async () => {
    const { epoch } = await readMeta();
    await writeStored(epoch, "ada", bundleKey(1), "ticket");
    await forgetDevice();
    expect(await writeStored(epoch, "ada", bundleKey(1), "late ticket")).toBe(false);
    expect(await readStored(bundleKey(1))).toBeUndefined();
    expect((await readMeta()).owner).toBeNull();
  });
  it("deletes events two days after they end, and data that was not refreshed for 30 days", async () => {
    const { epoch } = await readMeta();
    const put = (key: string, value: unknown) => writeStored(epoch, "ada", key, value);
    await put(bundleKey(1), bundle(NOW - 3 * DAY, NOW));
    await put(mapKey(1), "map");
    await put(pendingKey(1), {});
    await put(bundleKey(2), bundle(NOW - DAY, NOW));
    await put(bundleKey(3), bundle(NOW + 90 * DAY, NOW - 31 * DAY));
    await put(EVENTS_KEY, { syncedAt: new Date(NOW).toISOString(), events: [{ id: 1, endDate: new Date(NOW - 3 * DAY).toISOString() }, { id: 2, endDate: new Date(NOW - DAY).toISOString() }] });
    await pruneStored(NOW);
    for (const key of [bundleKey(1), mapKey(1), pendingKey(1), bundleKey(3)]) expect(await readStored(key), key).toBeUndefined();
    expect(await readStored(bundleKey(2))).toBeDefined();
    expect((await readStored<{ events: Array<{ id: number }> }>(EVENTS_KEY))?.events.map(({ id }) => id)).toEqual([2]);
  });
  it("also removes the push subscription and shown notifications of the account", async () => {
    const [unsubscribe, close] = [vi.fn(async () => true), vi.fn()];
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) }, getNotifications: async () => [{ close }] }) } });
    await forgetDevice();
    vi.unstubAllGlobals();
    expect(unsubscribe).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });
});
