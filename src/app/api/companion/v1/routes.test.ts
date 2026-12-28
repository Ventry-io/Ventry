// @vitest-environment node
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const mock = {
    session: vi.fn(), count: vi.fn(), registration: vi.fn(), events: vi.fn(), pushKey: vi.fn(),
    saved: { findMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
    push: { findMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  };
  return mock;
});
vi.mock("@/lib/auth/session", () => ({ getSession: m.session }));
vi.mock("@/lib/redis", () => ({ countRequests: m.count }));
vi.mock("@/lib/push/send", () => ({ pushConfig: m.pushKey }));
vi.mock("@/lib/prisma/prisma", () => {
  const prisma = { registration: { findFirst: m.registration }, event: { findMany: m.events }, savedSession: m.saved, pushSubscription: m.push, $transaction: (work: (tx: unknown) => unknown) => work(prisma) };
  return { prisma };
});
import { GET as getEvent } from "./events/[id]/route";
import { DELETE as unsave, PUT as save } from "./events/[id]/saved/[key]/route";
import { GET as getEvents } from "./events/route";
import { DELETE as unsubscribe, GET as getPush, POST as subscribe } from "./push/route";

const req = (method = "GET", body?: unknown) => new NextRequest("https://ventry.test/api/companion/v1", { method, body: body === undefined ? undefined : JSON.stringify(body) });
const at = (id: string, key = "s1") => ({ params: Promise.resolve({ id, key }) });
const registration = (over = {}, event = {}) => ({
  id: "r1", status: "CONFIRMED", ticketId: 42, expiresAt: null, checkedInAt: null, stayFeeCents: 0, preferences: {}, notificationsMuted: false,
  payments: [], registrationItems: [],
  event: {
    id: 7, name: "Con", startDate: new Date("2027-05-10"), endDate: new Date("2027-05-12"), status: "PUBLISHED", location: { name: "Hall", city: "Berlin" },
    requireApproval: false, venueMap: null, communityEnabled: true, communityOpenAfterEnd: false, communityModerated: true, products: [],
    schedule: [{ id: "s1", title: "Panel", startTime: "2027-05-10T10:00", endTime: "2027-05-10T11:00", location: "Room 1" }, { title: "No id", startTime: "2027-05-10T12:00" }],
    ...event,
  },
  ...over,
});
const subscription = () => ({
  endpoint: "https://fcm.googleapis.com/fcm/send/abc", timeZone: "Europe/Berlin",
  keys: { p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url"), auth: randomBytes(16).toString("base64url") },
});

beforeEach(() => {
  vi.resetAllMocks();
  m.session.mockResolvedValue({ user: { id: "ada" }, session: { id: "session-1" } });
  m.count.mockResolvedValue(1);
  m.registration.mockResolvedValue(registration());
  m.saved.findMany.mockResolvedValue([]);
  m.push.findMany.mockResolvedValue([]);
  m.pushKey.mockReturnValue({ publicKey: "public", privateKey: "secret", subject: "x" });
});

describe("companion API", () => {
  const all = [() => getEvents(req()), () => getEvent(req(), at("7")), () => save(req("PUT"), at("7")), () => unsave(req("DELETE"), at("7")), () => getPush(req()), () => subscribe(req("POST", subscription())), () => unsubscribe(req("DELETE", { endpoint: subscription().endpoint }))];
  const untouched = () => { for (const mock of [m.registration, m.events, m.saved.upsert, m.saved.deleteMany, m.push.upsert, m.push.deleteMany]) expect(mock).not.toHaveBeenCalled(); };

  it("answers nobody without a session", async () => {
    m.session.mockResolvedValue(null);
    for (const call of all) expect((await call()).status).toBe(401);
    untouched();
  });
  it("limits requests per account, and works without the counter", async () => {
    m.count.mockResolvedValue(121);
    for (const call of all) expect((await call()).status).toBe(429);
    untouched();
    m.count.mockRejectedValue(new Error("redis down"));
    expect((await getEvent(req(), at("7"))).status).toBe(200);
  });
  it("shows and changes nothing of an event without an own registration", async () => {
    m.registration.mockResolvedValue(null);
    expect((await getEvent(req(), at("7"))).status).toBe(404);
    expect((await save(req("PUT"), at("7"))).status).toBe(404);
    expect(m.registration.mock.calls[0][0].where).toMatchObject({ userId: "ada", eventId: 7, status: { not: "CANCELLED" } });
    expect(m.saved.upsert).not.toHaveBeenCalled();
    for (const id of ["0", "-1", "1.5", "x", "99999999999"]) expect((await getEvent(req(), at(id))).status).toBe(404);
  });
  it("lets no shared cache keep a ticket, and sends no names or payment data", async () => {
    const response = await getEvent(req(), at("7"));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["event", "registration", "saved", "schedule", "syncedAt", "ticket", "userId", "version"]);
    expect(Object.keys(body.registration).sort()).toEqual(["checkedInAt", "id", "muted", "payBy", "status", "tier"]);
    expect(body.ticket).toMatchObject({ number: 42, problem: null });
    expect(body.ticket.qr).toBeTruthy();
  });
  it("gives no QR code for tickets that are not valid", async () => {
    for (const [over, event] of [[{ status: "PENDING" }, { requireApproval: true }], [{ status: "WAITLISTED" }, {}], [{}, { status: "CANCELLED" }]]) {
      m.registration.mockResolvedValue(registration(over, event));
      const { ticket } = await (await getEvent(req(), at("7"))).json();
      expect(ticket.qr).toBeNull();
      expect(ticket.problem).toBeTruthy();
    }
  });
  it("marks saved sessions that moved or left the program", async () => {
    m.saved.findMany.mockResolvedValue([
      { sessionKey: "s1", title: "Panel", startTime: "2027-05-10T10:00", endTime: "2027-05-10T11:00", place: "Room 9" },
      { sessionKey: "gone", title: "Dance", startTime: "2027-05-10T20:00", endTime: "", place: "" },
    ]);
    const { saved } = await (await getEvent(req(), at("7"))).json();
    expect(saved).toMatchObject([{ key: "s1", place: "Room 1", removed: false, before: { place: "Room 9" } }, { key: "gone", removed: true, before: null }]);
  });
  it("saves only sessions of the program, for the own account, with the state from the server", async () => {
    expect((await save(req("PUT"), at("7"))).status).toBe(200);
    const { where, create } = m.saved.upsert.mock.calls[0][0];
    expect(where).toEqual({ userId_eventId_sessionKey: { userId: "ada", eventId: 7, sessionKey: "s1" } });
    expect(create).toMatchObject({ userId: "ada", title: "Panel", place: "Room 1" });
    for (const key of ["unknown", "1"]) expect((await save(req("PUT"), at("7", key))).status).toBe(409);
    expect(m.saved.upsert).toHaveBeenCalledTimes(1);
    await unsave(req("DELETE"), at("7"));
    expect(m.saved.deleteMany).toHaveBeenCalledWith({ where: { userId: "ada", eventId: 7, sessionKey: "s1" } });
  });
  it("lists only own events", async () => {
    m.events.mockResolvedValue([]);
    expect(await (await getEvents(req())).json()).toMatchObject({ version: 1, userId: "ada", events: [] });
    expect(m.events.mock.calls[0][0].where.registrations).toEqual({ some: { userId: "ada", status: { not: "CANCELLED" } } });
  });
});

describe("push subscriptions", () => {
  it("binds the browser to the account and the session", async () => {
    expect((await subscribe(req("POST", subscription()))).status).toBe(200);
    const { create, update } = m.push.upsert.mock.calls[0][0];
    // A browser that changes the account must leave the old one.
    for (const data of [create, update]) expect(data).toMatchObject({ userId: "ada", sessionId: "session-1", timeZone: "Europe/Berlin" });
  });
  it("rejects foreign hosts, broken keys, unknown time zones and extra fields", async () => {
    const valid = subscription();
    for (const body of [{ ...valid, endpoint: "https://127.0.0.1/a" }, { ...valid, keys: { ...valid.keys, auth: "short" } }, { ...valid, keys: { ...valid.keys, p256dh: "short" } }, { ...valid, timeZone: "Mars/Base" }, { ...valid, userId: "bob" }, null]) {
      expect((await subscribe(req("POST", body))).status).toBe(400);
    }
    expect(m.push.upsert).not.toHaveBeenCalled();
  });
  it("removes only own devices, and drops the oldest ones over the limit", async () => {
    await unsubscribe(req("DELETE", { endpoint: subscription().endpoint }));
    expect(m.push.deleteMany).toHaveBeenCalledWith({ where: { userId: "ada", endpoint: subscription().endpoint } });
    m.push.findMany.mockResolvedValue([{ id: "old" }]);
    await subscribe(req("POST", subscription()));
    expect(m.push.deleteMany).toHaveBeenLastCalledWith({ where: { id: { in: ["old"] } } });
  });
  it("sends only the public key, or null without push", async () => {
    expect(await (await getPush(req())).json()).toEqual({ publicKey: "public" });
    m.pushKey.mockReturnValue(null);
    expect(await (await getPush(req())).json()).toEqual({ publicKey: null });
    expect((await subscribe(req("POST", subscription()))).status).toBe(503);
  });
});
