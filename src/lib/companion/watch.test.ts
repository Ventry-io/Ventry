// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  events: vi.fn(), groups: vi.fn(), saved: vi.fn(), savedUpdate: vi.fn(), registrations: vi.fn(), registrationUpdate: vi.fn(), zones: vi.fn(),
  notify: vi.fn(), channels: vi.fn(),
}));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: {
  event: { findMany: m.events }, savedSession: { groupBy: m.groups, findMany: m.saved, updateMany: m.savedUpdate },
  registration: { findMany: m.registrations, updateMany: m.registrationUpdate }, pushSubscription: { findMany: m.zones },
} }));
vi.mock("@/lib/notifications", () => ({ createNotification: m.notify }));
vi.mock("@/lib/notification-preferences", () => ({ eventChannels: m.channels }));
import { sessionState } from "./program";
import { runCompanionWatch } from "./watch";

const NOW = new Date("2027-05-10T08:50:00Z"); // 10:50 in Berlin
const event = (schedule: unknown[]) => ({ id: 7, startDate: new Date("2027-05-10T06:00:00Z"), schedule, venueMap: null });
const panel = { id: "s1", title: "Panel", startTime: "2027-05-10T15:00", endTime: "2027-05-10T16:00", location: "Room 1" };
const stateOf = (start: string, end: string, place: string) => sessionState({ start, end, place });
const current = stateOf(panel.startTime, panel.endTime, "Room 1");

beforeEach(() => {
  vi.resetAllMocks();
  for (const list of [m.events, m.groups, m.saved, m.registrations, m.zones]) list.mockResolvedValue([]);
  m.savedUpdate.mockResolvedValue({ count: 1 });
  m.registrationUpdate.mockResolvedValue({ count: 1 });
  m.channels.mockResolvedValue(["EMAIL", "IN_APP", "PUSH", "TELEGRAM"]);
});

describe("runCompanionWatch", () => {
  it("tells attendees about a new room once, claimed before sending", async () => {
    const old = stateOf(panel.startTime, panel.endTime, "Room 2");
    m.events.mockResolvedValue([event([panel])]);
    m.groups.mockResolvedValue([{ sessionKey: "s1", alerted: old }]);
    m.saved.mockResolvedValue([{ id: "a", userId: "ada", title: "Panel" }, { id: "b", userId: "bob", title: "Panel" }]);
    m.savedUpdate.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }); // another server took bob
    expect(await runCompanionWatch(NOW)).toBe(1);
    expect(m.savedUpdate).toHaveBeenCalledWith({ where: { id: "a", alerted: old }, data: { alerted: current } });
    expect(m.notify.mock.calls).toEqual([["ada", "EVENT", "New place: Panel", "Mon, May 10, 3:00 PM to 4:00 PM, Room 1", "/companion#/7/schedule"]]);
    // Only attendees who are still registered.
    expect(m.saved.mock.calls[0][0].where.user).toEqual({ registrations: { some: { eventId: 7, status: { not: "CANCELLED" } } } });
  });
  it("stays quiet without a change, and about sessions that are over", async () => {
    m.events.mockResolvedValue([event([panel])]);
    m.groups.mockResolvedValue([{ sessionKey: "s1", alerted: current }, { sessionKey: "gone", alerted: stateOf("2027-05-08T10:00", "", "") }]);
    expect(await runCompanionWatch(NOW)).toBe(0);
    expect(m.notify).not.toHaveBeenCalled();
  });
  it("reports a removed session, and goes on after a failed recipient", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.events.mockResolvedValue([event([])]);
    m.groups.mockResolvedValue([{ sessionKey: "s1", alerted: current }]);
    m.saved.mockResolvedValue([{ id: "a", userId: "ada", title: "Panel" }, { id: "b", userId: "bob", title: "Panel" }]);
    m.notify.mockRejectedValueOnce(new Error("down"));
    expect(await runCompanionWatch(NOW)).toBe(1);
    expect(m.notify.mock.calls[1].slice(0, 3)).toEqual(["bob", "EVENT", "Off the program: Panel"]);
  });
  it("reminds by the clock of the phone, with push and the app only", async () => {
    m.events.mockResolvedValue([event([{ ...panel, startTime: "2027-05-10T11:00", endTime: "" }])]);
    m.zones.mockResolvedValue([{ timeZone: "Europe/Berlin" }, { timeZone: "America/New_York" }]);
    m.saved.mockResolvedValue([{ id: "a", userId: "ada" }]);
    expect(await runCompanionWatch(NOW)).toBe(1);
    expect(m.notify).toHaveBeenCalledWith("ada", "EVENT", "Soon: Panel", "Mon, May 10, 11:00 AM, Room 1", "/companion#/7/schedule", { channels: ["IN_APP", "PUSH"] });
    expect(m.saved.mock.calls[0][0].where.user.registrations.some.notificationsMuted).toBe(false);
  });
  it("reminds of the payment deadline once", async () => {
    m.registrations.mockResolvedValue([{ id: "r1", userId: "ada", eventId: 7, event: { name: "Con" } }, { id: "r2", userId: "bob", eventId: 7, event: { name: "Con" } }]);
    m.registrationUpdate.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await runCompanionWatch(NOW)).toBe(1);
    expect(m.registrationUpdate.mock.calls[0][0].where).toMatchObject({ id: "r1", deadlineRemindedAt: null });
    expect(m.notify).toHaveBeenCalledTimes(1);
  });
});
