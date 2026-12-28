// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://ventry.test";
const stored = new Map<string, Response>();
const key = (request: string | { url: string }) => new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
const cache = {
  match: async (request: string) => stored.get(key(request))?.clone(),
  put: async (request: string, response: Response) => { stored.set(key(request), response); },
  add: async (request: string) => { stored.set(key(request), new Response("offline page")); },
  delete: async (request: { url: string }) => stored.delete(key(request)),
  keys: async () => [...stored.keys()].map(url => ({ url })),
};
const fetchMock = vi.fn();
const showNotification = vi.fn();
const openWindow = vi.fn();
type Handler = (event: Record<string, unknown>) => void;
let handlers: Record<string, Handler>;

beforeEach(async () => {
  stored.clear();
  vi.resetAllMocks();
  handlers = {};
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self: {
      location: { origin: ORIGIN }, registration: { showNotification }, skipWaiting: () => undefined,
      clients: { claim: () => undefined, matchAll: async () => [], openWindow },
      addEventListener: (name: string, handler: Handler) => { handlers[name] = handler; },
    },
    caches: { open: async () => cache, match: cache.match, keys: async () => [], delete: async () => true },
    fetch: fetchMock, URL, Response, Set, Promise, setTimeout: (work: () => void) => setTimeout(work, 5),
  });
  await dispatch("install");
});
async function dispatch(name: string, event: Record<string, unknown> = {}) {
  const work: Array<Promise<unknown>> = [];
  handlers[name]({ ...event, waitUntil: (promise: Promise<unknown>) => work.push(promise) });
  await Promise.all(work);
}
function get(path: string, { mode = "cors", method = "GET" } = {}): Promise<Response> | undefined {
  let answer: Promise<Response> | undefined;
  handlers.fetch({ request: { url: ORIGIN + path, mode, method }, respondWith: (response: Promise<Response>) => { answer = response; } });
  return answer;
}
const online = (files: Record<string, string>) => fetchMock.mockImplementation(async (request: string | { url: string }) => {
  const body = files[key(request).slice(ORIGIN.length)];
  return new Response(body ?? "missing", { status: body === undefined ? 404 : 200 });
});
const offline = () => fetchMock.mockRejectedValue(new TypeError("offline"));
const storeShell = () => dispatch("message", { data: { type: "store-shell", urls: [`${ORIGIN}/_next/static/b.js`, `${ORIGIN}/api/companion/v1/events`, "https://evil.test/_next/static/x.js"] } });
const PAGE = "<script src=\"/_next/static/a.js\"></script>";

describe("service worker", () => {
  it("stores the page and its files, but never API answers or foreign files", async () => {
    online({ "/companion": PAGE, "/_next/static/a.js": "a", "/_next/static/b.js": "b" });
    await storeShell();
    expect([...stored.keys()].sort()).toEqual(["/_next/static/a.js", "/_next/static/b.js", "/companion", "/offline.html"].map(path => ORIGIN + path));
    offline();
    expect(await (await get("/companion", { mode: "navigate" }))?.text()).toBe(PAGE);
    expect(await (await get("/_next/static/a.js"))?.text()).toBe("a");
    expect(await (await get("/events/7", { mode: "navigate" }))?.text()).toBe("offline page");
  });
  it("does not touch API requests or anything but GET", () => {
    expect(get("/api/companion/v1/events/7")).toBeUndefined();
    expect(get("/api/export", { mode: "navigate" })).toBeUndefined();
    expect(get("/companion", { method: "POST", mode: "navigate" })).toBeUndefined();
  });
  it("keeps the old version until the new one is complete, then removes old files", async () => {
    online({ "/companion": PAGE, "/_next/static/a.js": "a", "/_next/static/b.js": "b" });
    await storeShell();
    const next = PAGE.replace("a.js", "new.js");
    online({ "/companion": next, "/_next/static/b.js": "b" });
    await storeShell();
    expect(await stored.get(`${ORIGIN}/companion`)?.clone().text()).toBe(PAGE);
    online({ "/companion": next, "/_next/static/b.js": "b", "/_next/static/new.js": "new" });
    await storeShell();
    expect(await stored.get(`${ORIGIN}/companion`)?.clone().text()).toBe(next);
    expect(stored.has(`${ORIGIN}/_next/static/a.js`)).toBe(false);
  });
  it("shows the copy if the connection hangs, and the network version otherwise", async () => {
    online({ "/companion": PAGE, "/_next/static/a.js": "a", "/_next/static/b.js": "b" });
    await storeShell();
    expect(await (await get("/_next/static/b.js"))?.text()).toBe("b");
    fetchMock.mockReturnValue(new Promise(() => undefined));
    expect(await (await get("/companion", { mode: "navigate" }))?.text()).toBe(PAGE);
  });
  it("shows push messages, and opens only pages of this site", async () => {
    await dispatch("push", { data: { json: () => ({ title: "New place: Panel", body: "Room 2", link: "/companion#/7/schedule" }) } });
    expect(showNotification).toHaveBeenCalledWith("New place: Panel", expect.objectContaining({ body: "Room 2", data: { link: "/companion#/7/schedule" } }));
    await dispatch("push", { data: { json: () => { throw new Error("broken"); } } });
    expect(showNotification).toHaveBeenLastCalledWith("Event update", expect.anything());
    const click = (link: string) => dispatch("notificationclick", { notification: { close: () => undefined, data: { link } } });
    await click("/companion#/7/schedule");
    expect(openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/companion#/7/schedule`);
    await click("https://evil.test/");
    expect(openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/companion`);
  });
});
