// @vitest-environment node
import path from "node:path";
import { NextRequest } from "next/server";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { createValidFileMatcher } from "next/dist/server/lib/find-page-file";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(), upsert: vi.fn(), createNotification: vi.fn(), sendPush: vi.fn(), loadBundle: vi.fn(), runWatch: vi.fn(), sessionReminder: vi.fn(), paymentReminder: vi.fn(),
}));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: {
  user: { findFirst: mocks.findUser }, savedSession: { upsert: mocks.upsert, findUnique: async () => ({ alerted: "new" }), findMany: async () => [] },
  pushSubscription: { count: async () => 1 }, registration: { findMany: async () => [] },
} }));
vi.mock("@/lib/notifications", () => ({ createNotification: mocks.createNotification }));
vi.mock("@/lib/push/send", () => ({ sendPush: mocks.sendPush, pushConfig: () => ({}) }));
vi.mock("@/lib/companion/server", () => ({ loadCompanionBundle: mocks.loadBundle }));
vi.mock("@/lib/companion/watch", () => ({ runCompanionWatch: mocks.runWatch, sendSessionReminder: mocks.sessionReminder, sendPaymentReminder: mocks.paymentReminder }));
import { GET, POST } from "./route.debug";

const SECRET = "s".repeat(32);
const call = (body: unknown, headers: Record<string, string> = {}) => POST(new NextRequest("https://ventry.localhost:3443/api/debug", {
  method: "POST", body: JSON.stringify(body), headers: { host: "ventry.localhost:3443", "x-debug-secret": SECRET, ...headers },
}));
const push = { action: "push", user: "ada", title: "Hi" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5433/ventry");
  vi.stubEnv("DEBUG_API_SECRET", SECRET);
  mocks.findUser.mockResolvedValue({ id: "ada" });
  mocks.sendPush.mockResolvedValue(1);
  mocks.loadBundle.mockResolvedValue({ event: { name: "Con" }, schedule: [{ key: "s1", savable: true, title: "Panel", start: "2099-05-10T10:00", end: "2099-05-10T11:00", place: "Room 1" }] });
});
afterEach(() => vi.unstubAllEnvs());

describe("debug API stays on the developer machine", () => {
  it("is a route only under next dev, never in a build", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://ventry.localhost:3443");
    const { default: config } = await import("@root/next.config");
    const appDir = path.resolve("src/app");
    const isRoute = (phase: string, file: string) => createValidFileMatcher(config(phase).pageExtensions ?? [], appDir).isAppRouterPage(path.join(appDir, file));
    expect(isRoute(PHASE_DEVELOPMENT_SERVER, "api/debug/route.debug.ts")).toBe(true);
    for (const phase of [PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER]) {
      expect(isRoute(phase, "api/debug/route.debug.ts")).toBe(false);
      expect(isRoute(phase, "api/health/route.ts")).toBe(true);
    }
  });

  it.each([
    ["production mode", { NODE_ENV: "production" }, {}],
    ["test mode", { NODE_ENV: "test" }, {}],
    ["a remote database", { DATABASE_URL: "postgresql://u:p@db.example.com:5432/ventry" }, {}],
    ["a Prisma Accelerate database", { DATABASE_URL: "prisma+postgres://accelerate.prisma-data.net/?api_key=x" }, {}],
    ["a host that only starts like a local one", { DATABASE_URL: "postgresql://u:p@localhost.example.com/ventry" }, {}],
    ["no database URL", { DATABASE_URL: "" }, {}],
    ["no secret on the server", { DEBUG_API_SECRET: "" }, { "x-debug-secret": "" }],
    ["a short secret", { DEBUG_API_SECRET: "short" }, { "x-debug-secret": "short" }],
    ["a wrong secret", {}, { "x-debug-secret": "x".repeat(32) }],
    ["the deployed dev host", {}, { host: "dev-ventry.m-loeffler.de" }],
    ["another port", {}, { host: "ventry.localhost:443" }],
  ])("answers 404 and does nothing with %s", async (_, env, headers) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const response = await call(push, headers);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found" });
    const read = await GET(new NextRequest("https://ventry.localhost:3443/api/debug?user=ada", { headers: { host: "ventry.localhost:3443", "x-debug-secret": SECRET, ...headers } }));
    expect(read.status).toBe(404);
    expect(mocks.findUser).not.toHaveBeenCalled();
    expect(mocks.sendPush).not.toHaveBeenCalled();
  });
});

describe("debug API actions", () => {
  it("sends push messages and notifications to the given user", async () => {
    expect(await (await call(push)).json()).toMatchObject({ accepted: 1 });
    expect(mocks.sendPush).toHaveBeenCalledWith("ada", expect.objectContaining({ title: "Hi" }));
    await call({ action: "notification", user: "ada", title: "Hi", link: "/companion" });
    expect(mocks.createNotification).toHaveBeenCalledWith("ada", "EVENT", "Hi", undefined, "/companion", { channels: ["IN_APP", "PUSH"] });
  });

  it("rejects unknown users, actions and links to other sites", async () => {
    expect((await call({ ...push, link: "//example.com" })).status).toBe(400);
    expect((await call({ action: "sql", user: "ada" })).status).toBe(400);
    mocks.findUser.mockResolvedValue(null);
    expect((await call(push)).status).toBe(404);
    expect(mocks.sendPush).not.toHaveBeenCalled();
  });

  it("changes only what this user saw before, not the event", async () => {
    const response = await call({ action: "session-change", user: "ada", eventId: 7, change: "place" });
    expect(await response.json()).toMatchObject({ session: "Panel", processed: true });
    const { create } = mocks.upsert.mock.calls[0][0];
    expect(create).toMatchObject({ userId: "ada", eventId: 7, sessionKey: "s1", place: "Old room (debug)", startTime: "2099-05-10T10:00" });
    expect(mocks.runWatch).toHaveBeenCalledOnce();
  });

  it("sends reminders only for events of the user", async () => {
    await call({ action: "session-reminder", user: "ada", eventId: 7 });
    expect(mocks.sessionReminder).toHaveBeenCalledWith("ada", 7, expect.objectContaining({ key: "s1" }));
    await call({ action: "payment-reminder", user: "ada", eventId: 7 });
    expect(mocks.paymentReminder).toHaveBeenCalledWith("ada", 7, "Con");
    mocks.loadBundle.mockResolvedValue(null);
    expect((await call({ action: "payment-reminder", user: "ada", eventId: 8 })).status).toBe(404);
  });
});
