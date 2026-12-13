import EventMessageMail from "@/components/emails/EventMessageMail";
import type { Prisma } from "@/generated/prisma";
import { renderComponentToHTML } from "@/lib/helpers/html";
import { sendMail } from "@/lib/mail";
import { createNotification } from "@/lib/notifications";
import { prisma } from "@/lib/prisma/prisma";
import { decideTelegramRetry, defaultDeliveryPolicy } from "@/lib/telegram/delivery";
import { TelegramError } from "@/lib/telegram/errors";
import { sendTelegramToUser } from "@/lib/telegram/send";
import { type AudienceCategory, audienceFilterSchema, buildAudienceWhere } from "./audience";
import { renderTemplate } from "./template";
import { unsubscribeUrl } from "./unsubscribe";

export type Channel = "EMAIL" | "IN_APP" | "TELEGRAM";
export const CHANNELS: Channel[] = ["IN_APP", "TELEGRAM", "EMAIL"];
/**
 * Deliveries per channel and dispatcher run. Channels have separate quotas so a slow SMTP queue never
 * holds back Telegram or in-app messages.
 * ponytail: fixed per-channel throughput; make it configurable when an SMTP provider allows more.
 */
export const BATCH_SIZE: Record<Channel, number> = { EMAIL: 50, TELEGRAM: 200, IN_APP: 500 };
const DEFAULT_INTERVAL_MS = 60_000;

/** Pause between dispatcher runs; 0 disables the in-process scheduler (external cron instead). */
export const dispatchIntervalMs = (env: NodeJS.ProcessEnv = process.env) => {
  const ms = Number(env.COMMUNICATIONS_DISPATCH_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
  return Number.isFinite(ms) ? ms : DEFAULT_INTERVAL_MS;
};

/**
 * Rough time until `jobs` deliveries of one channel are processed: one quota per run. Ignores retries
 * and other campaigns sharing the queue. An external cron is assumed to run about once a minute.
 */
export function estimateDurationMs(jobs: number, channel: Channel, intervalMs = dispatchIntervalMs()) {
  return Math.ceil(jobs / BATCH_SIZE[channel]) * (intervalMs > 0 ? intervalMs : DEFAULT_INTERVAL_MS);
}

export const MAX_ATTEMPTS = 4;
/** Pause between sends inside a batch to stay under SMTP provider rate limits. */
export const SEND_DELAY_MS = Number(process.env.COMMUNICATION_SEND_DELAY_MS ?? 200);
/** A delivery stuck in SENDING longer than this (crashed worker) is retried. */
const STALE_LOCK_MS = 10 * 60_000;

export function retryDelayMs(attempt: number) {
  return 60_000 * 5 ** (attempt - 1); // 1m, 5m, 25m
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Snapshot the audience of every due campaign into delivery jobs. The SCHEDULED -> SENDING
 * transition is a conditional update, so concurrent runs claim each campaign at most once,
 * and cancelling only matches SCHEDULED, so a claimed campaign can no longer be cancelled.
 */
export async function claimDueCampaigns(now = new Date()) {
  const due = await prisma.communicationCampaign.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: now } },
    select: { id: true, eventId: true, filter: true, category: true, channels: true },
  });
  const claimed: string[] = [];
  for (const campaign of due) {
    const { count } = await prisma.communicationCampaign.updateMany({
      where: { id: campaign.id, status: "SCHEDULED" },
      data: { status: "SENDING", startedAt: now },
    });
    if (!count) continue;
    const filter = audienceFilterSchema.parse(campaign.filter);
    const recipients = await prisma.registration.findMany({
      where: buildAudienceWhere(campaign.eventId, filter, campaign.category as AudienceCategory),
      select: { id: true, userId: true },
    });
    await prisma.communicationDelivery.createMany({
      data: recipients.flatMap((r) =>
        campaign.channels.map((channel) => ({ campaignId: campaign.id, registrationId: r.id, userId: r.userId, channel })),
      ),
      skipDuplicates: true,
    });
    claimed.push(campaign.id);
  }
  return claimed;
}

type Campaign = Prisma.CommunicationCampaignGetPayload<{ include: { event: { select: { id: true; name: true; organizationId: true } } } }>;

async function deliver(
  delivery: { id: string; registrationId: string; userId: string; channel: string },
  campaign: Campaign,
  baseUrl: string,
) {
  const registration = await prisma.registration.findFirst({
    where: { id: delivery.registrationId, eventId: campaign.eventId },
    select: { ticketId: true, marketingOptOut: true, user: { select: { name: true, email: true } } },
  });
  // Consent is rechecked at send time: an opt-out after scheduling still wins.
  if (!registration || (campaign.category === "MARKETING" && registration.marketingOptOut)) return { skipped: "Recipient opted out or left the event" };

  const values = { name: registration.user.name ?? "Attendee", eventName: campaign.event.name, ticketId: String(registration.ticketId) };
  const subject = renderTemplate(campaign.subject, values);
  const body = renderTemplate(campaign.body, values);
  const eventUrl = `${baseUrl}/events/${campaign.eventId}`;

  if (delivery.channel === "IN_APP") {
    await createNotification(delivery.userId, "EVENT", subject, body, `/events/${campaign.eventId}`, { telegram: false });
    return {};
  }

  const unsubscribe = campaign.category === "MARKETING" ? unsubscribeUrl(baseUrl, delivery.registrationId) : undefined;

  if (delivery.channel === "TELEGRAM") {
    const text = [subject, body, eventUrl, unsubscribe && `Unsubscribe: ${unsubscribe}`].filter(Boolean).join("\n\n");
    const messageId = await sendTelegramToUser(delivery.userId, text, campaign.event.organizationId);
    return messageId === null ? { skipped: "Telegram not connected" } : { providerMessageId: String(messageId) };
  }

  const html = await renderComponentToHTML(EventMessageMail, { eventName: campaign.event.name, subject, body, eventUrl, unsubscribeUrl: unsubscribe });
  const host = new URL(baseUrl || "http://localhost").hostname;
  const result = await sendMail(registration.user.email, subject, html, {
    // Stable per job so providers that dedupe on Message-ID drop retried duplicates.
    messageId: `<${delivery.id}@${host}>`,
    headers: unsubscribe ? { "List-Unsubscribe": `<${unsubscribe}>` } : undefined,
  });
  if (!result.success) throw new Error(result.error instanceof Error ? result.error.message : String(result.error ?? "Rejected"));
  return { providerMessageId: result.messageId };
}

/** Process one batch of due deliveries across all sending campaigns. Safe to run concurrently. */
export async function processDeliveries(baseUrl: string, now = new Date()) {
  const batches = await Promise.all(
    CHANNELS.map((channel) =>
      prisma.communicationDelivery.findMany({
        where: {
          channel,
          campaign: { status: "SENDING" },
          OR: [
            { status: "PENDING", nextAttemptAt: { lte: now } },
            { status: "SENDING", lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } },
          ],
        },
        orderBy: { nextAttemptAt: "asc" },
        take: BATCH_SIZE[channel],
        select: { id: true, status: true, lockedAt: true, attempts: true, registrationId: true, userId: true, channel: true, campaignId: true },
      }),
    ),
  );
  // Fast channels first, so throttled email never delays them.
  const due = batches.flat();

  const campaigns = new Map<string, Campaign>();
  let processed = 0;
  for (const delivery of due) {
    // Lock by compare-and-set on the row we read; a parallel worker loses the race and skips.
    const { count } = await prisma.communicationDelivery.updateMany({
      where: { id: delivery.id, status: delivery.status, lockedAt: delivery.lockedAt },
      data: { status: "SENDING", lockedAt: now, attempts: { increment: 1 } },
    });
    if (!count) continue;
    processed++;
    const attempt = delivery.attempts + 1;

    let campaign = campaigns.get(delivery.campaignId);
    if (!campaign) {
      campaign = await prisma.communicationCampaign.findUniqueOrThrow({
        where: { id: delivery.campaignId },
        include: { event: { select: { id: true, name: true, organizationId: true } } },
      });
      campaigns.set(campaign.id, campaign);
    }

    try {
      const result = await deliver(delivery, campaign, baseUrl);
      await prisma.communicationDelivery.update({
        where: { id: delivery.id },
        data: result.skipped
          ? { status: "SKIPPED", lockedAt: null, lastError: result.skipped }
          : { status: "SENT", lockedAt: null, sentAt: new Date(), providerMessageId: result.providerMessageId ?? null, lastError: null },
      });
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      let status: "PENDING" | "FAILED" | "UNCONFIRMED" = attempt >= MAX_ATTEMPTS ? "FAILED" : "PENDING";
      let delayMs = retryDelayMs(attempt);
      // Telegram decides its own retry: a timed-out send may have arrived, so it is never blindly resent.
      if (error instanceof TelegramError) {
        const decision = decideTelegramRetry(error, { policy: defaultDeliveryPolicy(campaign.category), attempt, maxAttempts: MAX_ATTEMPTS });
        status = decision.action === "retry" ? "PENDING" : decision.action === "fail" ? "FAILED" : "UNCONFIRMED";
        if (decision.action === "retry") delayMs = decision.delayMs;
      }
      await prisma.communicationDelivery.update({
        where: { id: delivery.id },
        data: { status, lockedAt: null, lastError: message, nextAttemptAt: new Date(now.getTime() + delayMs) },
      });
    }
    if (delivery.channel === "EMAIL" && SEND_DELAY_MS > 0) await sleep(SEND_DELAY_MS);
  }

  await completeFinishedCampaigns();
  return processed;
}

async function completeFinishedCampaigns() {
  const sending = await prisma.communicationCampaign.findMany({ where: { status: "SENDING" }, select: { id: true } });
  for (const { id } of sending) {
    const open = await prisma.communicationDelivery.count({ where: { campaignId: id, status: { in: ["PENDING", "SENDING"] } } });
    if (!open) await prisma.communicationCampaign.updateMany({ where: { id, status: "SENDING" }, data: { status: "SENT", completedAt: new Date() } });
  }
}

export async function runDispatcher(baseUrl: string) {
  const claimed = await claimDueCampaigns();
  const processed = await processDeliveries(baseUrl);
  return { claimed: claimed.length, processed };
}

export async function campaignStats(campaignIds: string[]) {
  const rows = await prisma.communicationDelivery.groupBy({
    by: ["campaignId", "channel", "status"],
    where: { campaignId: { in: campaignIds } },
    _count: { _all: true },
  });
  const stats: Record<string, Record<string, number>> = {};
  /** Deliveries still waiting or in flight, per campaign and channel. */
  const open: Record<string, Partial<Record<Channel, number>>> = {};
  for (const row of rows) {
    stats[row.campaignId] ??= { PENDING: 0, SENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0, UNCONFIRMED: 0 };
    stats[row.campaignId][row.status] += row._count._all;
    if (row.status === "PENDING" || row.status === "SENDING") {
      open[row.campaignId] ??= {};
      open[row.campaignId][row.channel] = (open[row.campaignId][row.channel] ?? 0) + row._count._all;
    }
  }
  return { stats, open };
}
