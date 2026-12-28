import { type ServerEnv, serverEnv } from "@/env/server";
import { CHANNELS, claimDueCampaigns, dispatchIntervalMs, processChannel } from "./dispatcher";
import { appUrl } from "@/lib/app-url";
import { runCompanionWatch } from "@/lib/companion/watch";
import { pruneNotifications } from "@/lib/notifications";

/**
 * Runs the outbox dispatcher inside the server process. Claiming and every channel are separate lanes:
 * a lane still busy from the last tick (slow SMTP, Telegram rate limit) is skipped, the others go on.
 * Claims and job locks are compare-and-set, so several instances may run it at once.
 * Set COMMUNICATIONS_DISPATCH_INTERVAL_MS=0 to disable it and trigger POST /api/communications/dispatch instead.
 */
export function startDispatchScheduler(env: ServerEnv = serverEnv) {
  const intervalMs = dispatchIntervalMs(env);
  if (intervalMs <= 0) return null;
  const baseUrl = env.BETTER_AUTH_URL || env.NEXTAUTH_URL || appUrl();

  const busy = new Set<string>();
  const lane = async (name: string, work: () => Promise<unknown>) => {
    if (busy.has(name)) return;
    busy.add(name);
    try {
      await work();
    } catch (error) {
      console.error(`Communication dispatcher (${name}) failed:`, error);
    } finally {
      busy.delete(name);
    }
  };
  const tick = async () => {
    await lane("claim", () => claimDueCampaigns());
    await Promise.all([
      ...CHANNELS.map((channel) => lane(channel, () => processChannel(baseUrl, channel))),
      lane("companion", () => runCompanionWatch()),
      lane("notification-retention", () => pruneNotifications()),
    ]);
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref(); // never keep a process (build worker, test) alive just for this
  return { tick, stop: () => clearInterval(timer) };
}
