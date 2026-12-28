// @vitest-environment node
import { createECDH, randomBytes } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ findMany: vi.fn(), deleteMany: vi.fn() }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { pushSubscription: m } }));
import { isPushEndpoint } from "./endpoint";
import { sendPush } from "./send";

const keys = generateVAPIDKeys();
const browser = createECDH("prime256v1");
const device = (id: string, endpoint: string) => ({ id, endpoint, p256dh: browser.generateKeys("base64url"), auth: randomBytes(16).toString("base64url") });
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "https://ventry.test");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("isPushEndpoint", () => {
  it("accepts the push services of the browsers", () => {
    for (const url of ["https://fcm.googleapis.com/fcm/send/a", "https://updates.push.services.mozilla.com/wpush/v2/a", "https://wns2-par02p.notify.windows.com/w/?token=a", "https://web.push.apple.com/a"]) expect(isPushEndpoint(url)).toBe(true);
  });
  it("rejects every other address", () => {
    for (const url of ["http://fcm.googleapis.com/a", "https://localhost/a", "https://169.254.169.254/", "https://fcm.googleapis.com.evil.test/a", "https://evilpush.apple.com/a", "https://fcm.googleapis.com:8443/a", "https://user:pass@fcm.googleapis.com/a", "nonsense"]) expect(isPushEndpoint(url), url).toBe(false);
  });
});

describe("sendPush", () => {
  it("sends an encrypted message without redirects, only to devices with a running session", async () => {
    m.findMany.mockResolvedValue([device("d1", "https://fcm.googleapis.com/fcm/send/a")]);
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    expect(await sendPush("u1", { title: "New place: Panel", body: "Room 2", link: "/companion#/1/schedule" })).toBe(1);
    expect(m.findMany.mock.calls[0][0].where).toEqual({ userId: "u1", session: { expiresAt: { gt: expect.any(Date) } } });
    const [, init] = fetchMock.mock.calls[0];
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(Buffer.from(init.body).toString()).not.toContain("Room 2");
  });
  it("deletes subscriptions that the push service no longer knows, and keeps the others", async () => {
    m.findMany.mockResolvedValue([410, 404, 500].map(status => device(`d${status}`, `https://fcm.googleapis.com/${status}`)));
    fetchMock.mockImplementation(async (url: string) => new Response(null, { status: Number(url.split("/").at(-1)) }));
    expect(await sendPush("u1", { title: "x" })).toBe(0);
    expect(m.deleteMany.mock.calls.map(([{ where }]) => where.id).sort()).toEqual(["d404", "d410"]);
  });
  it("never contacts an unknown host from the database, and one broken device does not stop the others", async () => {
    m.findMany.mockResolvedValue([device("a", "https://10.0.0.1/"), { ...device("b", "https://fcm.googleapis.com/b"), p256dh: "broken" }, device("c", "https://fcm.googleapis.com/c")]);
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    expect(await sendPush("u1", { title: "x" })).toBe(1);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["https://fcm.googleapis.com/c"]);
  });
  it("does nothing without keys", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(await sendPush("u1", { title: "x" })).toBe(0);
    expect(m.findMany).not.toHaveBeenCalled();
  });
});
