import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./dispatcher", () => ({
  runDispatcher: vi.fn(),
  dispatchIntervalMs: (env: NodeJS.ProcessEnv) => Number(env.COMMUNICATIONS_DISPATCH_INTERVAL_MS ?? 60_000),
}));

import { runDispatcher } from "./dispatcher";
import { startDispatchScheduler } from "./scheduler";

const run = runDispatcher as unknown as ReturnType<typeof vi.fn>;

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("startDispatchScheduler", () => {
  it("runs the dispatcher every interval with the app URL", async () => {
    vi.useFakeTimers();
    run.mockResolvedValue({ claimed: 0, processed: 0 });
    const scheduler = startDispatchScheduler({ COMMUNICATIONS_DISPATCH_INTERVAL_MS: "1000", BETTER_AUTH_URL: "https://ventry.test" } as NodeJS.ProcessEnv);
    await vi.advanceTimersByTimeAsync(2500);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledWith("https://ventry.test");
    scheduler?.stop();
  });

  it("never overlaps a slow run and survives failures", async () => {
    let finish = () => {};
    run.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; })).mockRejectedValueOnce(new Error("db down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const scheduler = startDispatchScheduler({ COMMUNICATIONS_DISPATCH_INTERVAL_MS: "1000" } as NodeJS.ProcessEnv);
    const first = scheduler?.tick();
    await scheduler?.tick(); // skipped: first run still in flight
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await first;
    await scheduler?.tick();
    expect(error).toHaveBeenCalledWith("Communication dispatcher failed:", expect.any(Error));
    scheduler?.stop();
  });

  it("is disabled with interval 0", () => {
    expect(startDispatchScheduler({ COMMUNICATIONS_DISPATCH_INTERVAL_MS: "0" } as NodeJS.ProcessEnv)).toBeNull();
  });
});
