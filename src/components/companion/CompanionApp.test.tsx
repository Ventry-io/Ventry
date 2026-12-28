import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bundleKey, clearStored, readMeta, readStored, writeStored } from "@/lib/companion/store";
import type { CompanionBundle } from "@/lib/companion/contract";

const session = vi.hoisted(() => ({ value: { data: null, isPending: false, error: null } as { data: { user: { id: string } } | null; isPending: boolean; error: unknown } }));
vi.mock("@/lib/auth/client", () => ({ useSession: () => session.value }));
vi.mock("@/components/events/map/AttendeeVenueMap", () => ({ default: ({ goTo }: { goTo: string | null }) => <p>Map to {goTo}</p> }));
vi.mock("@/components/events/map/VenueMap", () => ({ default: () => null }));
vi.mock("@/components/events/community/CommunitySection", () => ({ default: () => <p>Posts</p> }));
import CompanionApp from "./CompanionApp";
import CompanionGuard from "./CompanionGuard";
import Onboarding from "./Onboarding";
import PushSettings from "./PushSettings";

const event = { id: 7, name: "Test Con", startDate: "2099-05-10T08:00:00Z", endDate: "2099-05-12T18:00:00Z", place: "Hall, Berlin", cancelled: false };
const panel = { key: "s1", title: "Panel", start: "2099-05-10T10:00", end: "2099-05-10T11:00", place: "Room 1" };
const bundle = (over: Partial<CompanionBundle> = {}): CompanionBundle => ({
  version: 1, userId: "ada", syncedAt: new Date().toISOString(),
  event: { ...event, hasMap: true, community: { openAfterEnd: false, moderated: true } },
  registration: { id: "r1", status: "CONFIRMED", tier: "Weekend", checkedInAt: null, payBy: null, muted: false },
  ticket: { number: 42, qr: "qr-of-ada", problem: null },
  schedule: [{ ...panel, placeId: "p", description: "", savable: true }], saved: [], ...over,
});

let server: { userId: string | null; online: boolean; bundle: CompanionBundle; pushKey: string | null };
const calls: string[] = [];
const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
  if (!server.online) throw new TypeError("Failed to fetch");
  calls.push(`${init?.method ?? "GET"} ${input}`);
  if (!server.userId) return new Response("{}", { status: 401 });
  if (input === "/api/companion/v1/events") return Response.json({ version: 1, userId: server.userId, syncedAt: new Date().toISOString(), events: [event] });
  if (input.includes("/saved/")) {
    server.bundle = bundle({ saved: init?.method === "PUT" ? [{ ...panel, before: null, removed: false }] : [] });
    return Response.json({});
  }
  if (input === "/api/companion/v1/events/7") return Response.json(server.bundle);
  if (input === "/api/event/7/venue-map") return Response.json({ map: { outdoor: { locations: [] }, floors: [], locations: [] }, sessions: [] });
  if (input === "/api/companion/v1/push") return Response.json(init?.method === "POST" ? { subscribed: true } : { publicKey: server.pushKey });
  if (input.startsWith("/api/notifications")) return Response.json({ notifications: [{ id: "n", title: "Doors open", body: null, link: "/events/7", createdAt: event.startDate }, { id: "o", title: "Other event", body: null, link: "/events/8", createdAt: event.startDate }] });
  return Response.json({});
});

const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent("hashchange")); });
const expectAccessible = async (root: HTMLElement) => {
  // jsdom has no layout, so contrast is checked in the browser.
  const { violations } = await axe.run(root, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0].html}`)).toEqual([]);
};

beforeEach(async () => {
  await clearStored();
  calls.length = 0;
  localStorage.clear();
  server = { userId: "ada", online: true, bundle: bundle(), pushKey: "key" };
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  window.scrollTo = vi.fn() as never;
  window.location.hash = "";
  session.value = { data: { user: { id: "ada" } }, isPending: false, error: null };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("CompanionApp", () => {
  it("shows every screen, accessible and with the state of the data", async () => {
    const { container } = render(<CompanionApp />);
    await screen.findByRole("heading", { level: 1, name: "Test Con" });
    expect(screen.getByRole("status").textContent).toMatch(/^Last updated: /);
    await expectAccessible(container);
    const nav = within(screen.getByRole("navigation", { name: "Companion" }));
    expect(nav.getAllByRole("link").map(link => link.textContent)).toEqual(["Home", "Ticket", "Schedule", "Map", "Community"]);
    for (const [hash, name] of [["ticket", "My ticket"], ["schedule", "My schedule"], ["map/s1", "Venue map"], ["notifications", "Notifications"]]) {
      go(`#/7/${hash}`);
      await screen.findByRole("heading", { level: 1, name });
      await expectAccessible(container);
    }
    expect(await screen.findByText("Doors open")).toBeTruthy();
    expect(screen.queryByText("Other event")).toBeNull();
    go("#/7/map/s1");
    expect(await screen.findByText("Map to s1")).toBeTruthy();
  });

  it("shows the install hint on phones, also without an upcoming event", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 15) Chrome/143.0.0.0 Mobile");
    fetchMock.mockImplementationOnce(async () => Response.json({ version: 1, userId: "ada", syncedAt: new Date().toISOString(), events: [] }));
    render(<CompanionApp />);
    await screen.findByRole("heading", { level: 1, name: "No upcoming events" });
    expect(await screen.findByRole("complementary", { name: "Install the app" }, { timeout: 6000 })).toBeTruthy();
    vi.spyOn(navigator, "userAgent", "get").mockRestore();
  }, 10_000);

  it("keeps the navigation without an upcoming event", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json({ version: 1, userId: "ada", syncedAt: new Date().toISOString(), events: [] }));
    const { container } = render(<CompanionApp />);
    await screen.findByRole("heading", { level: 1, name: "No upcoming events" });
    const links = within(screen.getByRole("navigation", { name: "Companion" })).getAllByRole("link");
    expect(links.map(link => link.getAttribute("href"))).toEqual(["#/home", "#/ticket", "#/schedule"]);
    go("#/ticket");
    await screen.findByRole("heading", { level: 1, name: "No ticket" });
    await expectAccessible(container);
  });

  it("shows ticket and schedule offline after one visit, marked as old", async () => {
    render(<CompanionApp />);
    await screen.findByRole("heading", { level: 1, name: "Test Con" });
    await waitFor(async () => expect(await readStored("map:7")).toBeDefined());
    cleanup();
    server.online = false;
    go("#/7/ticket");
    render(<CompanionApp />);
    expect(await screen.findByTitle("QR code of ticket 42")).toBeTruthy();
    expect(await screen.findByText(/No connection. You see the state of .* can be out of date/)).toBeTruthy();
    expect(screen.getByText(/The check-in decides/)).toBeTruthy();
  });

  it("saves a session offline and sends it once the connection is back", async () => {
    render(<CompanionApp />);
    await screen.findByRole("heading", { level: 1, name: "Test Con" });
    go("#/7/schedule");
    server.online = false;
    fireEvent.click(await screen.findByRole("button", { name: "Save Panel" }));
    await screen.findByText(/Your changes are sent later/);
    expect(screen.getByRole("button", { name: "Save Panel" }).getAttribute("aria-pressed")).toBe("true");
    cleanup(); // also after the app was closed
    server.online = true;
    render(<CompanionApp />);
    await waitFor(() => expect(calls).toContain("PUT /api/companion/v1/events/7/saved/s1"));
    await waitFor(async () => expect(await readStored("pending:7")).toEqual({}));
    expect((await screen.findByRole("button", { name: "Save Panel" })).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows a changed room until the visitor confirms it", async () => {
    server.bundle = bundle({ saved: [{ ...panel, removed: false, before: { ...panel, place: "Room 9" } }] });
    render(<CompanionApp />);
    expect(await screen.findByText("Changed: Panel")).toBeTruthy();
    expect(screen.getByText(/Before: .*Room 9/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Got it: Panel" }));
    await waitFor(() => expect(screen.queryByText("Changed: Panel")).toBeNull());
    await waitFor(() => expect(calls).toContain("PUT /api/companion/v1/events/7/saved/s1"));
  });

  it("deletes the ticket of the old account when somebody else signs in", async () => {
    await writeStored((await readMeta()).epoch, "bob", bundleKey(7), bundle({ userId: "bob", ticket: { number: 13, qr: "qr-of-bob", problem: null } }));
    await writeStored((await readMeta()).epoch, "bob", bundleKey(9), "other event of bob");
    go("#/7/ticket");
    render(<CompanionApp />);
    expect(await screen.findByTitle("QR code of ticket 42")).toBeTruthy();
    expect(screen.queryByText("Ticket 13")).toBeNull();
    expect(await readStored(bundleKey(9))).toBeUndefined();
    expect((await readMeta()).owner).toBe("ada");
  });

  it("deletes everything when the session has ended", async () => {
    await writeStored((await readMeta()).epoch, "ada", bundleKey(7), bundle());
    server.userId = null;
    render(<CompanionApp />);
    expect((await screen.findByRole("link", { name: "Sign in" })).getAttribute("href")).toBe("/login?callbackUrl=%2Fcompanion");
    await waitFor(async () => expect(await readStored(bundleKey(7))).toBeUndefined());
  });
});

describe("CompanionGuard", () => {
  const stored = async () => (await readStored(bundleKey(7))) !== undefined;
  beforeEach(async () => { await writeStored((await readMeta()).epoch, "ada", bundleKey(7), bundle()); });

  it("keeps the ticket for its owner, and while nobody knows who is signed in", async () => {
    for (const value of [session.value, { data: null, isPending: true, error: null }, { data: null, isPending: false, error: new Error("offline") }]) {
      session.value = value;
      render(<CompanionGuard />);
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(await stored()).toBe(true);
      cleanup();
    }
  });
  it("deletes it for another account and after the sign-out", async () => {
    session.value = { data: { user: { id: "bob" } }, isPending: false, error: null };
    render(<CompanionGuard />);
    await waitFor(async () => expect(await stored()).toBe(false));
    cleanup();
    await writeStored((await readMeta()).epoch, "ada", bundleKey(7), bundle());
    session.value = { data: null, isPending: false, error: null };
    render(<CompanionGuard />);
    await waitFor(async () => expect(await stored()).toBe(false));
  });
});

describe("push messages", () => {
  const unsubscribe = vi.fn(async () => true);
  const device = { endpoint: "https://fcm.googleapis.com/x", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/x", keys: {} }), unsubscribe };
  const browser = (permission: NotificationPermission, answer: NotificationPermission = permission, subscribed = false) => {
    const pushManager = { getSubscription: vi.fn(async () => subscribed ? device : null), subscribe: vi.fn(async () => device) };
    const registration = { pushManager };
    vi.stubGlobal("PushManager", class {});
    const requestPermission = vi.fn(async () => answer);
    vi.stubGlobal("Notification", { permission, requestPermission });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration), addEventListener: vi.fn(), removeEventListener: vi.fn() } });
    return { requestPermission, pushManager };
  };
  // Unmounted first, because the companion removes its listener from the service worker.
  afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "serviceWorker"); });

  it("asks only after a click, and subscribes after a yes", async () => {
    const { requestPermission, pushManager } = browser("default", "granted");
    render(<PushSettings />);
    const button = await screen.findByRole("button", { name: "Turn on push messages" });
    expect(requestPermission).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByRole("button", { name: "Turn off push messages" })).toBeTruthy();
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: "key" });
    expect(calls).toContain("POST /api/companion/v1/push");
  });
  it("accepts a no, and explains how to undo it", async () => {
    const { pushManager } = browser("default", "denied");
    render(<PushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on push messages" }));
    expect(await screen.findByText(/Your browser blocks notifications/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });
  it("turns push off on the server and in the browser", async () => {
    browser("granted", "granted", true);
    render(<PushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off push messages" }));
    expect(await screen.findByRole("button", { name: "Turn on push messages" })).toBeTruthy();
    expect(calls).toContain("DELETE /api/companion/v1/push");
    expect(unsubscribe).toHaveBeenCalled();
  });
  it("names the other channels where push does not work", async () => {
    render(<PushSettings />);
    expect(await screen.findByText(/This browser has no push messages/)).toBeTruthy();
    cleanup();
    browser("default");
    server.pushKey = null;
    render(<PushSettings />);
    expect(await screen.findByText(/not set up on this site.*by email/)).toBeTruthy();
  });

  it("asks on the home screen, but never on the ticket", async () => {
    browser("default");
    go("#/7/ticket");
    render(<CompanionApp />);
    await screen.findByTitle("QR code of ticket 42");
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByRole("dialog")).toBeNull();
    go("#/7/home");
    await expectAccessible(await screen.findByRole("dialog", { name: "Don't miss a room change" }));
  });
  it("turns push on from the dialog, and asks again after the next sign-in", async () => {
    const { requestPermission } = browser("default", "granted");
    render(<Onboarding />);
    const button = await screen.findByRole("button", { name: "Turn on" });
    expect(requestPermission).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toContain("POST /api/companion/v1/push");
    cleanup();
    browser("granted"); // the sign-out removed the subscription
    render(<Onboarding />);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
  it("does not ask again after \"Not now\" or after push was turned off", async () => {
    const expectSilence = async () => {
      cleanup();
      calls.length = 0;
      browser("default");
      render(<Onboarding />);
      await waitFor(() => expect(calls).toContain("GET /api/companion/v1/push"));
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(screen.queryByRole("dialog")).toBeNull();
    };
    browser("default");
    render(<Onboarding />);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await expectSilence();
    cleanup();
    localStorage.clear();
    browser("granted", "granted", true);
    render(<PushSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off push messages" }));
    await screen.findByRole("button", { name: "Turn on push messages" });
    await expectSilence();
  });
  it("explains a no of the browser, and does not ask where push is impossible", async () => {
    browser("default", "denied");
    render(<Onboarding />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("dialog", { name: "Notifications are blocked" })).toBeTruthy();
    cleanup();
    server.pushKey = null;
    calls.length = 0;
    browser("default");
    render(<Onboarding />);
    await waitFor(() => expect(calls).toContain("GET /api/companion/v1/push"));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("has the settings without an event", async () => {
    browser("default");
    fetchMock.mockImplementationOnce(async () => Response.json({ version: 1, userId: "ada", syncedAt: new Date().toISOString(), events: [] }));
    go("#/notifications");
    const { container } = render(<CompanionApp />);
    await screen.findByRole("heading", { level: 1, name: "Notifications" });
    expect(await screen.findByRole("button", { name: "Turn on push messages" })).toBeTruthy();
    await expectAccessible(container);
  });
});
