import { isAndroid, isIos, isStandalone } from "./device";

type InstallEvent = Event & { prompt: () => Promise<{ outcome?: string } | undefined> };
/**
 * "prompt": the browser can install after one tap. "menu" and "ios": the visitor has to use the menu of the browser.
 * "computer": the companion is for phones. "checking": the browser can still make an offer.
 */
export type InstallWay = "checking" | "prompt" | "menu" | "ios" | "computer" | "installed";

/** Only in this browser, never on the server: "closed" for good, "installed", or the time in milliseconds until which the hint stays away. */
const KEY = "ventry-companion-install-hint";
const LATER_MS = 14 * 24 * 60 * 60 * 1000;
/** Some browsers, such as Firefox, never offer the installation to the page. */
const WAIT_MS = 4_000;
const listeners = new Set<() => void>();
let offer: InstallEvent | null = null;
let waited = false;
let installed = false;

const changed = () => { for (const listener of listeners) listener(); };
const remember = (value: string) => {
  localStorage.setItem(KEY, value);
  changed();
};

export const closeHintForGood = () => remember("closed");
export const closeHintForNow = () => remember(String(Date.now() + LATER_MS));
export const isHintClosedForGood = () => localStorage.getItem(KEY) === "closed";

function finish() {
  installed = true;
  remember("installed");
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", event => {
    // Computers keep the button of the browser itself.
    if (!isAndroid()) return;
    event.preventDefault();
    offer = event as InstallEvent;
    // Browsers make an offer only while the app is not installed, so somebody has removed it.
    installed = false;
    if (localStorage.getItem(KEY) === "installed") localStorage.removeItem(KEY);
    changed();
  });
  window.addEventListener("appinstalled", finish);
}

export function onInstallChange(listener: () => void) {
  listeners.add(listener);
  const timer = setTimeout(() => { waited = true; changed(); }, WAIT_MS);
  return () => {
    listeners.delete(listener);
    clearTimeout(timer);
  };
}

export function showHint() {
  if (isStandalone() || !(isIos() || isAndroid()) || isHintClosedForGood()) return false;
  const value = localStorage.getItem(KEY);
  return value !== "installed" && !(Number(value) > Date.now());
}

export function installWay(): InstallWay {
  if (installed || isStandalone()) return "installed";
  if (isIos()) return "ios";
  if (!isAndroid()) return "computer";
  return offer ? "prompt" : waited ? "menu" : "checking";
}

export async function install() {
  const current = offer;
  // The browser accepts each offer only once. After a "no", the page explains the menu.
  offer = null;
  waited = true;
  const choice = await current?.prompt();
  if (choice?.outcome === "accepted") finish();
  else closeHintForNow();
}
