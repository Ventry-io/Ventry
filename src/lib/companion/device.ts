import type { PushStatus } from "./contract";
import { clearStored } from "./store";

export type PushState = "unsupported" | "install-first" | "unavailable" | "denied" | "off" | "on";

const API = "/api/companion/v1/push";
/** Only in this browser: the visitor said "Not now" or turned push off, so the companion does not ask again by itself. */
const DECLINED_KEY = "ventry-companion-push-declined";
export const isPushDeclined = () => localStorage.getItem(DECLINED_KEY) !== null;
export const declinePush = () => localStorage.setItem(DECLINED_KEY, "1");

export const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** iPadOS calls itself a Mac, but no Mac has a touch screen. */
export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

export const isAndroid = () => /Android/.test(navigator.userAgent);

const registration = async () => ("serviceWorker" in navigator ? navigator.serviceWorker.getRegistration("/") : undefined);
const subscription = async () => (await registration())?.pushManager?.getSubscription() ?? null;

/** Installs the service worker, which then stores the page for offline use. */
export async function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const { active } = await navigator.serviceWorker.ready;
  active?.postMessage({ type: "store-shell", urls: performance.getEntriesByType("resource").map(({ name }) => name) });
}

const send = (method: "POST" | "DELETE", body: unknown) =>
  fetch(API, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function register(current: PushSubscription) {
  const { endpoint, keys } = current.toJSON();
  const response = await send("POST", { endpoint, keys, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  return response.ok;
}

/** Reads the state without asking for anything. Also renews the registration of a browser that has push turned on. */
export async function readPush(): Promise<{ state: PushState; publicKey: string | null }> {
  const none = (state: PushState) => ({ state, publicKey: null });
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return none(isIos() && !isStandalone() ? "install-first" : "unsupported");
  const response = await fetch(API);
  if (!response.ok) throw new Error("Could not load the push settings.");
  const { publicKey } = await response.json() as PushStatus;
  if (!publicKey) return none("unavailable");
  if (Notification.permission === "denied") return none("denied");
  const current = Notification.permission === "granted" ? await subscription() : null;
  return { state: current && await register(current) ? "on" : "off", publicKey };
}

/** Call only from a click: browsers ignore or punish a question that comes out of nowhere. */
export async function enablePush(publicKey: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const { pushManager } = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: publicKey };
  const current = await pushManager.subscribe(options).catch(async () => {
    // The browser still has a subscription for an older key of this deployment.
    await (await pushManager.getSubscription())?.unsubscribe();
    return pushManager.subscribe(options);
  });
  if (await register(current)) {
    // A sign-out ends push, so the companion may ask again after the next sign-in.
    localStorage.removeItem(DECLINED_KEY);
    return "on";
  }
  await current.unsubscribe();
  throw new Error("Could not turn on push messages.");
}

export async function disablePush(): Promise<PushState> {
  declinePush();
  const current = await subscription();
  if (!current) return "off";
  // Without the server, the browser still stops. The push service then reports the address as gone.
  await send("DELETE", { endpoint: current.endpoint }).catch(() => null);
  await current.unsubscribe();
  return "off";
}

/** Removes everything of the account from this device. The server forgets the browser together with the session. */
export async function forgetDevice() {
  const results = await Promise.allSettled([
    "indexedDB" in globalThis ? clearStored() : undefined,
    (async () => {
      await (await subscription())?.unsubscribe();
      for (const notification of await (await registration())?.getNotifications?.() ?? []) notification.close();
    })(),
  ]);
  for (const result of results) if (result.status === "rejected") console.warn("Could not clear the companion:", result.reason);
}
