import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/prisma", () => {
  const prisma = {
    communicationCampaign: { findMany: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    communicationDelivery: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), createMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
    registration: { findMany: vi.fn(), findFirst: vi.fn() },
    // Claim runs in one transaction (#172.1); the mock passes itself as the tx client.
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma };
});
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
import { BATCH_SIZE, campaignStats, claimDueCampaigns, estimateDurationMs, MAX_ATTEMPTS, processDeliveries } from "./dispatcher";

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
  channels: ["EMAIL", "IN_APP", "TELEGRAM"],
  subject: "Hi {{name}}",
  body: "Body",
  event: { id: 9, name: "Con", organizationId: "org1" },
};
const delivery = (over: object = {}) => ({
  id: "d1", status: "PENDING", lockedAt: null, attempts: 0, registrationId: "r1", userId: "u1", channel: "EMAIL", campaignId: "c1", ...over,
});

/** The dispatcher queries each channel separately; serve every job only to its channel's query. */
const due = (jobs: Array<{ channel: string }>) =>
  m.communicationDelivery.findMany.mockImplementation(async ({ where }: { where: { channel: string } }) => jobs.filter((job) => job.channel === where.channel));

const reg = ({ email = "ada@example.com", marketingOptOut = false, muted = false, prefs = {} }: { email?: string; marketingOptOut?: boolean; muted?: boolean; prefs?: object } = {}) =>
  m.registration.findFirst.mockResolvedValue({
    ticketId: 1,
    marketingOptOut,
    notificationsMuted: muted,
    user: { name: "Ada", email, notifyEmail: true, notifyTelegram: true, notifyInApp: true, ...prefs },
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.communicationCampaign.findUniqueOrThrow.mockResolvedValue(campaign);
  m.communicationCampaign.findMany.mockResolvedValue([]);
  m.communicationDelivery.updateMany.mockResolvedValue({ count: 1 });
  reg({ marketingOptOut: false, email: "ada@example.com" });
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
    due([delivery()]);
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).toHaveBeenCalledWith("ada@example.com", "Hi Ada", "<html/>", expect.objectContaining({
      messageId: "<d1@ventry.test>",
      headers: { "List-Unsubscribe": expect.stringContaining("/api/communications/unsubscribe?registrationId=r1&token="), "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }));
    expect(m.communicationDelivery.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SENT", providerMessageId: "m-1" }) }));
  });

  it("skips a job another worker already locked", async () => {
    due([delivery()]);
    m.communicationDelivery.updateMany.mockResolvedValue({ count: 0 });
    expect(await processDeliveries("https://ventry.test")).toBe(0);
    expect(mockedSendMail).not.toHaveBeenCalled();
  });

  it("skips opted-out recipients of marketing messages at send time", async () => {
    due([delivery()]);
    reg({ marketingOptOut: true, email: "a@b" });
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).not.toHaveBeenCalled();
    expect(m.communicationDelivery.update.mock.calls[0][0].data.status).toBe("SKIPPED");
  });

  it("sends transactional messages despite marketing opt-out", async () => {
    m.communicationCampaign.findUniqueOrThrow.mockResolvedValue({ ...campaign, category: "TRANSACTIONAL" });
    due([delivery()]);
    reg({ marketingOptOut: true, email: "a@b" });
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).toHaveBeenCalledWith("a@b", "Hi Ada", "<html/>", expect.objectContaining({ headers: undefined }));
  });

  it("requeues failures with backoff and fails permanently after the last attempt", async () => {
    mockedSendMail.mockResolvedValue({ success: false, error: "421 rate limited" });
    due([delivery({ attempts: 0 })]);
    await processDeliveries("https://ventry.test", new Date(0));
    expect(m.communicationDelivery.update.mock.calls[0][0].data).toMatchObject({ status: "PENDING", lastError: "421 rate limited", nextAttemptAt: new Date(60_000) });

    m.communicationDelivery.update.mockClear();
    due([delivery({ attempts: MAX_ATTEMPTS - 1 })]);
    await processDeliveries("https://ventry.test");
    expect(m.communicationDelivery.update.mock.calls[0][0].data.status).toBe("FAILED");
  });

  it("delivers in-app notifications", async () => {
    due([delivery({ channel: "IN_APP" })]);
    await processDeliveries("https://ventry.test");
    expect(createNotification).toHaveBeenCalledWith("u1", "EVENT", "Hi Ada", "Body", "/events/9", { channels: ["IN_APP"] });
    expect(mockedSendMail).not.toHaveBeenCalled();
  });

  it("marks sending campaigns as sent once no jobs are open", async () => {
    due([]);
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
      due([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test");
      expect(telegram).toHaveBeenCalledWith("u1", expect.stringMatching(/^Hi Ada\n\nBody\n\nhttps:\/\/ventry.test\/events\/9\n\nUnsubscribe: /), "org1");
      expect(status()).toMatchObject({ status: "SENT", providerMessageId: "42" });
    });

    it("skips users without a reachable chat", async () => {
      telegram.mockResolvedValue(null);
      due([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test");
      expect(status()).toMatchObject({ status: "SKIPPED", lastError: "Telegram not connected" });
    });

    it("never resends an unclear marketing delivery", async () => {
      telegram.mockRejectedValue(new TelegramError("delivery_unknown", "sendMessage", "timeout"));
      due([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test");
      expect(status().status).toBe("UNCONFIRMED");
    });

    it("retries rate limits after Telegram's retry_after and fails unreachable chats", async () => {
      telegram.mockRejectedValueOnce(new TelegramError("rate_limited", "sendMessage", "429", 429, 30));
      due([delivery({ channel: "TELEGRAM" })]);
      await processDeliveries("https://ventry.test", new Date(0));
      expect(status()).toMatchObject({ status: "PENDING", nextAttemptAt: new Date(30_000) });

      m.communicationDelivery.update.mockClear();
      telegram.mockRejectedValueOnce(new TelegramError("recipient_unreachable", "sendMessage", "blocked", 403));
      await processDeliveries("https://ventry.test");
      expect(status().status).toBe("FAILED");
    });
  });
});

describe("throughput and estimates", () => {
  it("gives each channel its own quota so email never holds back telegram or in-app", async () => {
    due([delivery({ id: "e", channel: "EMAIL" }), delivery({ id: "t", channel: "TELEGRAM" }), delivery({ id: "i", channel: "IN_APP" })]);
    await processDeliveries("https://ventry.test");
    const takes = Object.fromEntries(m.communicationDelivery.findMany.mock.calls.map(([q]) => [q.where.channel, q.take]));
    expect(takes).toEqual(BATCH_SIZE);
    expect(m.communicationDelivery.updateMany.mock.calls.map(([q]) => q.where.id).slice(0, 3)).toEqual(["i", "t", "e"]);
  });

  it("estimates one quota per dispatcher run", () => {
    expect(estimateDurationMs(0, "EMAIL", 60_000)).toBe(0);
    expect(estimateDurationMs(120, "EMAIL", 60_000)).toBe(3 * 60_000);
    expect(estimateDurationMs(120, "TELEGRAM", 60_000)).toBe(60_000);
    expect(estimateDurationMs(120, "EMAIL", 0)).toBe(3 * 60_000); // external cron: assume once a minute
  });

  it("reports open jobs per channel next to the totals", async () => {
    m.communicationDelivery.groupBy.mockResolvedValue([
      { campaignId: "c1", channel: "EMAIL", status: "PENDING", _count: { _all: 3 } },
      { campaignId: "c1", channel: "TELEGRAM", status: "SENT", _count: { _all: 2 } },
      { campaignId: "c1", channel: "EMAIL", status: "SENT", _count: { _all: 1 } },
    ]);
    const { stats, open } = await campaignStats(["c1"]);
    expect(stats.c1).toMatchObject({ PENDING: 3, SENT: 3 });
    expect(open.c1).toEqual({ EMAIL: 3 });
  });
});

describe("recipient settings", () => {
  const data = () => m.communicationDelivery.update.mock.calls[0][0].data;

  it("skips a channel the recipient disabled", async () => {
    reg({ prefs: { notifyEmail: false } });
    due([delivery()]);
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).not.toHaveBeenCalled();
    expect(data()).toMatchObject({ status: "SKIPPED", lastError: "Channel disabled by recipient" });
  });

  it("stops optional messages for a muted event", async () => {
    reg({ muted: true });
    due([delivery()]);
    await processDeliveries("https://ventry.test");
    expect(data()).toMatchObject({ status: "SKIPPED", lastError: "Recipient opted out or muted the event" });
  });

  it("delivers an operational email-only message in-app when the event is muted", async () => {
    m.communicationCampaign.findUniqueOrThrow.mockResolvedValue({ ...campaign, category: "TRANSACTIONAL", channels: ["EMAIL"] });
    reg({ muted: true });
    due([delivery()]);
    await processDeliveries("https://ventry.test");
    expect(mockedSendMail).not.toHaveBeenCalled();
    expect(createNotification).toHaveBeenCalledWith("u1", "EVENT", "Hi Ada", "Body", "/events/9", { channels: ["IN_APP"] });
    expect(data()).toMatchObject({ status: "SENT", providerMessageId: "in-app fallback" });
  });
});
