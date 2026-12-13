import { runDispatcher } from "./dispatcher";

const DEFAULT_INTERVAL_MS = 60_000;

/**
 * Runs the outbox dispatcher inside the server process. Claims and job locks are compare-and-set,
 * so several instances may run it at once. Set COMMUNICATIONS_DISPATCH_INTERVAL_MS=0 to disable it
 * (e.g. a dev machine pointed at a shared database) and trigger POST /api/communications/dispatch instead.
 */
export function startDispatchScheduler(env: NodeJS.ProcessEnv = process.env) {
  const intervalMs = Number(env.COMMUNICATIONS_DISPATCH_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return null;

  let running = false;
  const tick = async () => {
    if (running) return; // a slow batch (rate limits, SMTP) must not overlap the next tick
    running = true;
    try {
      await runDispatcher(env.BETTER_AUTH_URL ?? "");
    } catch (error) {
      console.error("Communication dispatcher failed:", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref(); // never keep a process (build worker, test) alive just for this
  return { tick, stop: () => clearInterval(timer) };
}
