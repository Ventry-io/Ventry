// Service worker of the companion. It stores the page without any user data. Tickets and schedules are in IndexedDB,
// see src/lib/companion/store.ts, so a sign-out can delete them without this file.
const CACHE = "companion-shell-v1";
const SHELL = "/companion";
const OFFLINE = "/offline.html";
/** Venue Wi-Fi often accepts a request and never answers. After this long, the stored copy is shown. */
const WAIT_MS = 4000;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("companion-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

const isAsset = url => url.origin === self.location.origin && url.pathname.startsWith("/_next/static/");

/** Stores the page with everything it needs, and deletes files of older versions. */
async function storeShell(loaded) {
  const page = await fetch(SHELL, { cache: "no-store" });
  if (!page.ok || page.redirected) return;
  const html = await page.clone().text();
  const inPage = html.match(/\/_next\/static\/[^"'\\\s<>)]+/g) ?? [];
  const wanted = new Set();
  for (const value of [...inPage, ...loaded]) {
    const url = new URL(value, self.location.origin);
    if (isAsset(url)) wanted.add(url.href);
  }
  const cache = await caches.open(CACHE);
  let complete = true;
  await Promise.all([...wanted].map(async href => {
    if (await cache.match(href)) return;
    const response = await fetch(href).catch(() => null);
    if (response?.ok) await cache.put(href, response);
    else complete = false;
  }));
  // The old version keeps working until the new one is complete.
  if (!complete) return;
  await cache.put(SHELL, page);
  for (const request of await cache.keys()) {
    if (isAsset(new URL(request.url)) && !wanted.has(request.url)) await cache.delete(request);
  }
}

self.addEventListener("message", event => {
  if (event.data?.type !== "store-shell" || !Array.isArray(event.data.urls)) return;
  event.waitUntil(storeShell(event.data.urls.filter(url => typeof url === "string")).catch(() => undefined));
});

/** The network answers if it can. The copy steps in for errors and for a connection that hangs. */
async function networkFirst(request, copyOf, waitMs) {
  const copy = await caches.match(copyOf, { cacheName: CACHE });
  if (!copy) return fetch(request);
  const network = fetch(request).then(response => response.status >= 500 ? copy : response, () => copy);
  return waitMs ? Promise.race([network, new Promise(resolve => setTimeout(() => resolve(copy), waitMs))]) : network;
}

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (url.pathname === SHELL) event.respondWith(networkFirst(request, SHELL, WAIT_MS));
    // API downloads and server errors of other pages stay as they are.
    else if (!url.pathname.startsWith("/api/")) event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE, { cacheName: CACHE })) ?? Response.error()));
    return;
  }
  if (isAsset(url)) event.respondWith(networkFirst(request, request.url, WAIT_MS));
});

self.addEventListener("push", event => {
  let message = {};
  try { message = event.data?.json() ?? {}; } catch { /* Browsers require a notification for every push. */ }
  event.waitUntil((async () => {
    await self.registration.showNotification(String(message.title || "Event update"), {
      body: String(message.body || ""), icon: "/companion/icon-192.png", data: { link: message.link },
    });
    for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "refresh" });
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(String(event.notification.data?.link || SHELL), self.location.origin);
  const url = target.origin === self.location.origin ? target.href : new URL(SHELL, self.location.origin).href;
  event.waitUntil((async () => {
    const [client] = await self.clients.matchAll({ type: "window" });
    try {
      if (client) {
        await client.focus();
        if (await client.navigate(url)) return;
      }
    } catch { /* The window cannot be reused, so open another one. */ }
    await self.clients.openWindow(url);
  })());
});
