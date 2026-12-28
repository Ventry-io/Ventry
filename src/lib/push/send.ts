// Version 4 has no default export, although its types still promise one.
import { serverEnv } from "@/env/server";
import { generateRequestDetails } from "web-push";
import { prisma } from "@/lib/prisma/prisma";
import { isPushEndpoint } from "./endpoint";

const TIMEOUT_MS = 10_000;
/** After this many seconds, the push service drops a message that it could not deliver. */
const TTL_SECONDS = 4 * 60 * 60;

export type PushMessage = { title: string; body?: string | null; link?: string | null };

/** Null while the deployment has no VAPID keys. Everything except push works without them. */
export function pushConfig() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, BETTER_AUTH_URL } = serverEnv;
  const subject = serverEnv.VAPID_SUBJECT || BETTER_AUTH_URL;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

/** Sends to every device of the user that is still signed in. Returns how many push services accepted the message. */
export async function sendPush(userId: string, { title, body, link }: PushMessage) {
  const vapidDetails = pushConfig();
  if (!vapidDetails) return 0;
  const devices = await prisma.pushSubscription.findMany({
    where: { userId, session: { expiresAt: { gt: new Date() } } },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  // Push services reject messages over 4 KB.
  const payload = JSON.stringify({ title: title.slice(0, 120), body: body?.slice(0, 400) ?? "", link: link ?? "/companion" });
  const sent = await Promise.all(devices.map(async ({ id, endpoint, p256dh, auth }) => {
    try {
      if (!isPushEndpoint(endpoint)) return false;
      const request = generateRequestDetails({ endpoint, keys: { p256dh, auth } }, payload, { vapidDetails, TTL: TTL_SECONDS });
      const response = await fetch(endpoint, {
        method: "POST", headers: request.headers as Record<string, string>, body: new Uint8Array(request.body as Buffer),
        redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      // The visitor revoked the permission or the browser replaced the subscription.
      if (response.status === 404 || response.status === 410) await prisma.pushSubscription.deleteMany({ where: { id } });
      else if (!response.ok) console.warn(`Push service ${new URL(endpoint).hostname} answered ${response.status}`);
      return response.ok;
    } catch (error) {
      // The endpoint is a secret, so it stays out of the log.
      console.warn("Push message failed:", error instanceof Error ? error.name : "unknown error");
      return false;
    }
  }));
  return sent.filter(Boolean).length;
}
