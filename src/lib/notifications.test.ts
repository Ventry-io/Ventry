import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { notification: { create: vi.fn(async () => ({ id: "n1" })) }, event: { findUnique: vi.fn(async () => ({ organizationId: "org1" })) } },
}));
vi.mock("@/lib/notifications-live", () => ({ publishNotificationEvent: vi.fn() }));
vi.mock("@/lib/telegram/send", () => ({ sendTelegramToUser: vi.fn(async () => 1) }));

import { sendTelegramToUser } from "@/lib/telegram/send";
import { createNotification } from "./notifications";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.BETTER_AUTH_URL = "https://ventry.test";
});

describe("createNotification", () => {
  it("mirrors event updates to Telegram via the event's organization bot", async () => {
    await createNotification("u1", "EVENT", "Registration updated", "Status: paid", "/events/9");
    await vi.waitFor(() =>
      expect(sendTelegramToUser).toHaveBeenCalledWith("u1", "Registration updated\n\nStatus: paid\n\nhttps://ventry.test/events/9", "org1"),
    );
  });

  it("does not mirror non-event notifications or opted-out calls", async () => {
    await createNotification("u1", "COMMENT", "New comment");
    await createNotification("u1", "EVENT", "Campaign", undefined, "/events/9", { telegram: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sendTelegramToUser).not.toHaveBeenCalled();
  });
});
