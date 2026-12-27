import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  create: vi.fn(async () => ({ id: "n1" })),
  user: vi.fn(),
  registration: vi.fn(),
  telegram: vi.fn(async () => 1),
  executeRaw: vi.fn(),
}));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: {
    notification: { create: m.create },
    user: { findUnique: m.user },
    registration: { findFirst: m.registration },
    event: { findUnique: vi.fn(async () => ({ organizationId: "org1" })) },
    $executeRaw: m.executeRaw,
  },
}));
vi.mock("@/lib/notifications-live", () => ({ publishNotificationEvent: vi.fn() }));
vi.mock("@/lib/telegram/send", () => ({ sendTelegramToUser: m.telegram }));

import { createNotification, pruneNotifications } from "./notifications";

const prefs = (over: object = {}) => m.user.mockResolvedValue({ notifyEmail: true, notifyTelegram: true, notifyInApp: true, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.BETTER_AUTH_URL = "https://ventry.test";
  prefs();
  m.registration.mockResolvedValue({ notificationsMuted: false });
});

describe("createNotification", () => {
  it("sends event updates in-app and to Telegram via the event's organization bot", async () => {
    await createNotification("u1", "EVENT", "Registration updated", "Status: paid", "/events/9");
    expect(m.create).toHaveBeenCalled();
    expect(m.registration).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "u1", eventId: 9 } }));
    await vi.waitFor(() =>
      expect(m.telegram).toHaveBeenCalledWith("u1", "Registration updated\n\nStatus: paid\n\nhttps://ventry.test/events/9", "org1"),
    );
  });

  it("follows the channel settings: no in-app entry when disabled, Telegram still", async () => {
    prefs({ notifyInApp: false });
    expect(await createNotification("u1", "EVENT", "Room assigned", undefined, "/events/9/room")).toBeNull();
    expect(m.create).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(m.telegram).toHaveBeenCalled());
  });

  it("keeps a muted event's notices in-app only", async () => {
    m.registration.mockResolvedValue({ notificationsMuted: true });
    await createNotification("u1", "EVENT", "Ticket answered", undefined, "/events/9");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(m.create).toHaveBeenCalled();
    expect(m.telegram).not.toHaveBeenCalled();
  });

  it("uses resolved channels as given and leaves other notification types in-app only", async () => {
    await createNotification("u1", "EVENT", "Campaign", undefined, "/events/9", { channels: ["IN_APP"] });
    await createNotification("u1", "COMMENT", "New comment");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(m.create).toHaveBeenCalledTimes(2);
    expect(m.user).not.toHaveBeenCalled();
    expect(m.telegram).not.toHaveBeenCalled();
  });
});

describe("pruneNotifications", () => {
  it("deletes in batches until a short batch, then waits an hour before running again", async () => {
    m.executeRaw.mockResolvedValueOnce(5000).mockResolvedValueOnce(5000).mockResolvedValueOnce(12);
    const now = 10 * 24 * 60 * 60 * 1000 * 100;

    expect(await pruneNotifications(now)).toBe(10_012);
    expect(m.executeRaw).toHaveBeenCalledTimes(3);

    expect(await pruneNotifications(now + 30 * 60 * 1000)).toBe(0);
    expect(m.executeRaw).toHaveBeenCalledTimes(3);

    m.executeRaw.mockResolvedValueOnce(0);
    expect(await pruneNotifications(now + 61 * 60 * 1000)).toBe(0);
    expect(m.executeRaw).toHaveBeenCalledTimes(4);
  });
});
