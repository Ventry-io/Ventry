import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/prisma", () => ({
  prisma: {
    communicationCampaign: { findMany: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    communicationDelivery: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), createMany: vi.fn(), count: vi.fn() },
    registration: { findMany: vi.fn(), findFirst: vi.fn() },
  },
}));
vi.mock("@/lib/mail", () => ({ sendMail: vi.fn() }));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("@/lib/telegram/send", () => ({ sendTelegramToUser: vi.fn() }));
vi.mock("@/lib/helpers/html", () => ({ renderComponentToHTML: vi.fn(async () => "<html/>") }));
process.env.COMMUNICATION_SEND_DELAY_MS = "0";
process.env.BETTER_AUTH_SECRET = "test-secret";

import { sendMail } from "@/lib/mail";
import { createNotification } from "@/lib/notifications";
import { prisma } from "@/lib/prisma/prisma";
import { TelegramError } from "@/lib/telegram/errors";
import { sendTelegramToUser } from "@/lib/telegram/send";
import { claimDueCampaigns, MAX_ATTEMPTS, processDeliveries } from "./dispatcher";

const m = prisma as unknown as {
  communicationCampaign: Record<string, ReturnType<typeof vi.fn>>;
  communicationDelivery: Record<string, ReturnType<typeof vi.fn>>;
  registration: Record<string, ReturnType<typeof vi.fn>>;
};
const mockedSendMail = sendMail as unknown as ReturnType<typeof vi.fn>;

const campaign = {
  id: "c1",
  eventId: 9,
  category: "MARKETING",
  channels: ["EMAIL"],
  subject: "Hi {{name}}",
  body: "Body",
  event: { id: 9, name: "Con", organizationId: "org1" },
};
const delivery = (over: object = {}) => ({
  id: "d1", status: "PENDING", lockedAt: null, attempts: 0, registrationId: "r1", userId: "u1", channel: "EMAIL", campaignId: "c1", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.communicationCampaign.findUniqueOrThrow.mockResolvedValue(campaign);
  m.communicationCampaign.findMany.mockResolvedValue([]);
  m.communicationDelivery.updateMany.mockResolvedValue({ count: 1 });
  m.registration.findFirst.mockResolvedValue({ ticketId: 1, marketingOptOut: false, user: { name: "Ada", email: "ada@example.com" } });
  mockedSendMail.mockResolvedValue({ success: true, messageId: "m-1" });
});

describe("claimDueCampaigns", () => {
  it("snapshots the event-scoped audience once and skips campaigns claimed elsewhere", async () => {
    m.communicationCampaign.findMany.mockResolvedValue([
      { id: "c1", eventId: 9, filter: {}, category: "MARKETING", channels: ["EMAIL", "IN_APP"] },
      { id: "c2", eventId: 9, filter: {}, category: "MARKETING", channels: ["EMAIL"] },
    ]);
    m.communicationCampaign.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    m.registration.findMany.mockResolvedValue([{ id: "r1", userId: "u1" }]);

    expect(await claimDueCampaigns()).toEqual(["c1"]);
    expect(m.communicationCampaign.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "c1", status: "SCHEDULED" } }));
    expect(m.registration.findMany).toHaveBeenCalledTimes(1);
    expect(m.registration.findMany.mock.calls[0][0].where).toMatchObject({ eventId: 9, marketingOptOut: false });
    expect(m.communicationDelivery.createMany).toHaveBeenCalledWith({
      data: [
        { campaignId: "c1", registrationId: "r1", userId: "u1", channel: "EMAIL" },
        { campaignId: "c1", registrationId: "r1", userId: "u1", channel: "IN_APP" },
      ],
      skipDuplicates: true,
    });
  });
});

describe("processDeliveries", () => {
  it("sends with a stable Message-ID per job and List-Unsubscribe for marketing", async () => {
    m.communicationDelivery.findMany.mockResolvedValue([delivery()]);
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).toHaveBeenCalledWith("ada@example.com", "Hi Ada", "<html/>", expect.objectContaining({
      messageId: "<d1@ventry.test>",
      headers: { "List-Unsubscribe": expect.stringContaining("/api/communications/unsubscribe?registrationId=r1&token=") },
    }));
    expect(m.communicationDelivery.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SENT", providerMessageId: "m-1" }) }));
  });

  it("skips a job another worker already locked", async () => {
    m.communicationDelivery.findMany.mockResolvedValue([delivery()]);
    m.communicationDelivery.updateMany.mockResolvedValue({ count: 0 });
    expect(await processDeliveries("https://ventry.test")).toBe(0);
    expect(mockedSendMail).not.toHaveBeenCalled();
  });

  it("skips opted-out recipients of marketing messages at send time", async () => {
    m.communicationDelivery.findMany.mockResolvedValue([delivery()]);
    m.registration.findFirst.mockResolvedValue({ ticketId: 1, marketingOptOut: true, user: { name: "Ada", email: "a@b" } });
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).not.toHaveBeenCalled();
    expect(m.communicationDelivery.update.mock.calls[0][0].data.status).toBe("SKIPPED");
  });

  it("sends transactional messages despite marketing opt-out", async () => {
    m.communicationCampaign.findUniqueOrThrow.mockResolvedValue({ ...campaign, category: "TRANSACTIONAL" });
    m.communicationDelivery.findMany.mockResolvedValue([delivery()]);
    m.registration.findFirst.mockResolvedValue({ ticketId: 1, marketingOptOut: true, user: { name: "Ada", email: "a@b" } });
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).toHaveBeenCalledWith("a@b", "Hi Ada", "<html/>", expect.objectContaining({ headers: undefined }));
  });

  it("requeues failures with backoff and fails permanently after the last attempt", async () => {
    mockedSendMail.mockResolvedValue({ success: false, error: "421 rate limited" });
    m.communicationDelivery.findMany.mockResolvedValue([delivery({ attempts: 0 })]);
    await processDeliveries("https://ventry.test", new Date(0));
    expect(m.communicationDelivery.update.mock.calls[0][0].data).toMatchObject({ status: "PENDING", lastError: "421 rate limited", nextAttemptAt: new Date(60_000) });

    m.communicationDelivery.update.mockClear();
    m.communicationDelivery.findMany.mockResolvedValue([delivery({ attempts: MAX_ATTEMPTS - 1 })]);
    await processDeliveries("https://ventry.test");
    expect(m.communicationDelivery.update.mock.calls[0][0].data.status).toBe("FAILED");
  });

  it("delivers in-app notifications", async () => {
    m.communicationDelivery.findMany.mockResolvedValue([delivery({ channel: "IN_APP" })]);
    await processDeliveries("https://ventry.test");
    expect(createNotification).toHaveBeenCalledWith("u1", "EVENT", "Hi Ada", "Body", "/events/9", { telegram: false });
    expect(mockedSendMail).not.toHaveBeenCalled();
  });

  it("marks sending campaigns as sent once no jobs are open", async () => {
    m.communicationDelivery.findMany.mockResolvedValue([]);
    m.communicationCampaign.findMany.mockResolvedValue([{ id: "c1" }]);
    m.communicationDelivery.count.mockResolvedValue(0);
    await processDeliveries("https://ventry.test");
    expect(m.communicationCampaign.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "c1", status: "SENDING" }, data: expect.objectContaining({ status: "SENT" }) }));
  });

  describe("telegram", () => {
    const telegram = sendTelegramToUser as unknown as ReturnType<typeof vi.fn>;
    const status = () => m.communicationDelivery.update.mock.calls[0][0].data;

    it("sends via the organization bot with unsubscribe link and stores the message id", async () => {
      telegram.mockResolvedValue(42);
      m.communicationDelivery.findMany.mockResolvedValue([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test");
      expect(telegram).toHaveBeenCalledWith("u1", expect.stringMatching(/^Hi Ada\n\nBody\n\nhttps:\/\/ventry.test\/events\/9\n\nUnsubscribe: /), "org1");
      expect(status()).toMatchObject({ status: "SENT", providerMessageId: "42" });
    });

    it("skips users without a reachable chat", async () => {
      telegram.mockResolvedValue(null);
      m.communicationDelivery.findMany.mockResolvedValue([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test");
      expect(status()).toMatchObject({ status: "SKIPPED", lastError: "Telegram not connected" });
    });

    it("never resends an unclear marketing delivery", async () => {
      telegram.mockRejectedValue(new TelegramError("delivery_unknown", "sendMessage", "timeout"));
      m.communicationDelivery.findMany.mockResolvedValue([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test");
      expect(status().status).toBe("UNCONFIRMED");
    });

    it("retries rate limits after Telegram's retry_after and fails unreachable chats", async () => {
      telegram.mockRejectedValueOnce(new TelegramError("rate_limited", "sendMessage", "429", 429, 30));
      m.communicationDelivery.findMany.mockResolvedValue([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test", new Date(0));
      expect(status()).toMatchObject({ status: "PENDING", nextAttemptAt: new Date(30_000) });

      m.communicationDelivery.update.mockClear();
      telegram.mockRejectedValueOnce(new TelegramError("recipient_unreachable", "sendMessage", "blocked", 403));
      await processDeliveries("https://ventry.test");
      expect(status().status).toBe("FAILED");
    });
  });
});
