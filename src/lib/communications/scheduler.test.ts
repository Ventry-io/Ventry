import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./dispatcher", () => ({
  CHANNELS: ["IN_APP", "TELEGRAM", "EMAIL"],
  claimDueCampaigns: vi.fn(),
  processChannel: vi.fn(),
  dispatchIntervalMs: (env: ServerEnv) => env.COMMUNICATIONS_DISPATCH_INTERVAL_MS,
}));

vi.mock("@/lib/companion/watch", () => ({ runCompanionWatch: vi.fn(async () => 0) }));
vi.mock("@/lib/notifications", () => ({ pruneNotifications: vi.fn(async () => 0) }));

import { type ServerEnv, createServerEnv } from "@/env/server";
import { claimDueCampaigns, processChannel } from "./dispatcher";
import { pruneNotifications } from "@/lib/notifications";
import { startDispatchScheduler } from "./scheduler";

const claim = claimDueCampaigns as unknown as ReturnType<typeof vi.fn>;
const channel = processChannel as unknown as ReturnType<typeof vi.fn>;
const env = (interval: string) => createServerEnv({ COMMUNICATIONS_DISPATCH_INTERVAL_MS: interval, BETTER_AUTH_URL: "https://ventry.test" });
const runs = (name: string) => channel.mock.calls.filter(([, ch]) => ch === name).length;

beforeEach(() => {
  claim.mockResolvedValue([]);
  channel.mockResolvedValue(0);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("startDispatchScheduler", () => {
  it("claims and runs every channel each interval with the app URL", async () => {
    vi.useFakeTimers();
    const scheduler = startDispatchScheduler(env("1000"));
    await vi.advanceTimersByTimeAsync(2500);
    expect(claim).toHaveBeenCalledTimes(2);
    expect(channel).toHaveBeenCalledWith("https://ventry.test", "TELEGRAM");
    expect([runs("IN_APP"), runs("TELEGRAM"), runs("EMAIL")]).toEqual([2, 2, 2]);
    expect(pruneNotifications).toHaveBeenCalledTimes(2); // hourly throttle lives in pruneNotifications
    scheduler?.stop();
  });

  it("keeps Telegram and in-app going while a slow email batch is still running", async () => {
    let finishEmail = () => {};
    channel.mockImplementation((_url: string, ch: string) =>
      ch === "EMAIL" ? new Promise<number>((resolve) => { finishEmail = () => resolve(0); }) : Promise.resolve(0));
    const scheduler = startDispatchScheduler(env("1000"));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const ticks = [scheduler?.tick()];
    await settle(); // first tick: in-app and Telegram done, email still hanging
    ticks.push(scheduler?.tick());
    await settle();
    expect([runs("IN_APP"), runs("TELEGRAM"), runs("EMAIL")]).toEqual([2, 2, 1]);
    finishEmail();
    await Promise.all(ticks);
    scheduler?.stop();
  });

  it("logs a failing lane and keeps the others", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    channel.mockImplementation((_url: string, ch: string) => (ch === "TELEGRAM" ? Promise.reject(new Error("429")) : Promise.resolve(0)));
    const scheduler = startDispatchScheduler(env("1000"));
    await scheduler?.tick();
    expect(error).toHaveBeenCalledWith("Communication dispatcher (TELEGRAM) failed:", expect.any(Error));
    expect(runs("EMAIL")).toBe(1);
    scheduler?.stop();
  });

  it("is disabled with interval 0", () => {
    expect(startDispatchScheduler(env("0"))).toBeNull();
  });
});
