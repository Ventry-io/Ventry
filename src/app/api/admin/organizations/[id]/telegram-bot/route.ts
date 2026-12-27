import { randomBytes, randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma/prisma";
import { BOT_TOKEN, botIdFromToken, decryptSecret, encryptSecret, officialBot, webhookUrl } from "@/lib/telegram/bots";
import { forgetToken, telegram } from "@/lib/telegram/client";
import { TelegramError } from "@/lib/telegram/errors";
import { organizationAccess, organizationChatsWhere } from "@/lib/telegram/organization";

const bodySchema = z.object({ token: z.string().trim().regex(BOT_TOKEN, "Paste the token BotFather gave you") }).strict();
type Params = { params: Promise<{ id: string }> };

const access = async (req: NextRequest, params: Params["params"]) => organizationAccess(req, (await params).id);

/**
 * Stops using a stored token: drops its cached client and, when the bot itself goes away, its webhook.
 * Best effort: the token may be revoked or undecryptable after a secret rotation.
 * Same bot with a rotated token must keep its webhook, which the new token just set.
 */
async function retireToken(encryptedToken: string, { removeWebhook }: { removeWebhook: boolean }) {
  let token: string;
  try {
    token = decryptSecret(encryptedToken);
  } catch {
    return;
  }
  forgetToken(token);
  if (removeWebhook) await telegram.deleteWebhook(token).catch(() => {});
}

const ownerOnly = () => NextResponse.json({ error: "Only the owner can manage the Telegram bot" }, { status: 403 });

async function present(organizationId: string, bot: { telegramId: bigint; username: string } | null) {
  const [counts, chats] = await Promise.all([
    bot ? prisma.telegramChat.groupBy({ by: ["type"], where: { botId: bot.telegramId, canPost: true }, _count: true }) : [],
    prisma.telegramChat.findMany({
      where: organizationChatsWhere(organizationId, bot),
      select: { id: true, title: true, type: true, canPost: true, botId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const official = officialBot();
  return {
    bot: bot && { username: bot.username, chats: Object.fromEntries(counts.map((row) => [row.type, row._count])) },
    /** Bot to add to new groups/channels. */
    groupBotUsername: bot?.username ?? official?.username ?? null,
    chats: chats.map(({ botId, user, ...chat }) => ({ ...chat, viaOwnBot: bot?.telegramId === botId, addedBy: user?.name ?? null })),
  };
}

// GET /api/admin/organizations/[id]/telegram-bot
export async function GET(req: NextRequest, { params }: Params) {
  const result = await access(req, params);
  if (result.error) return result.error;
  return NextResponse.json(await present(result.id, result.bot));
}

// PUT /api/admin/organizations/[id]/telegram-bot - connect or replace the organization's own bot.
export async function PUT(req: NextRequest, { params }: Params) {
  const result = await access(req, params);
  if (result.error) return result.error;
  if (!result.isOwner) return ownerOnly();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  const { token } = parsed.data;
  const telegramId = botIdFromToken(token);

  if (officialBot()?.telegramId === telegramId) return NextResponse.json({ error: "This is the official bot" }, { status: 409 });
  const taken = await prisma.telegramBot.findUnique({ where: { telegramId }, select: { organizationId: true } });
  if (taken && taken.organizationId !== result.id) return NextResponse.json({ error: "This bot is already used by another organization" }, { status: 409 });

  const id = result.bot?.id ?? randomUUID();
  const webhookSecret = randomBytes(32).toString("hex");
  let username: string;
  try {
    const me = await telegram.getMe(token);
    if (!me.is_bot || !me.username || BigInt(me.id) !== telegramId) return NextResponse.json({ error: "Invalid bot token" }, { status: 422 });
    username = me.username;
    await telegram.setWebhook(token, webhookUrl(id), webhookSecret);
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error;
    const message = error.kind === "invalid_credentials" ? "Telegram rejected this bot token" : `Telegram: ${error.description}`;
    return NextResponse.json({ error: message }, { status: error.kind === "delivery_unknown" ? 502 : 422 });
  }

  const previous = result.bot;
  if (previous) {
    const otherBot = previous.telegramId !== telegramId;
    await retireToken(previous.token, { removeWebhook: otherBot });
    // Different bot: its chats can no longer be reached through the new token.
    if (otherBot) await prisma.telegramChat.deleteMany({ where: { botId: previous.telegramId } });
  }
  const data = { telegramId, username, token: encryptSecret(token), webhookSecret };
  const bot = await prisma.telegramBot.upsert({ where: { organizationId: result.id }, create: { id, organizationId: result.id, ...data }, update: data });
  return NextResponse.json(await present(result.id, bot));
}

// DELETE /api/admin/organizations/[id]/telegram-bot - falls back to the official bot.
export async function DELETE(req: NextRequest, { params }: Params) {
  const result = await access(req, params);
  if (result.error) return result.error;
  if (!result.isOwner) return ownerOnly();
  const bot = result.bot;
  if (!bot) return NextResponse.json(await present(result.id, null));
  await retireToken(bot.token, { removeWebhook: true });
  await prisma.$transaction([
    prisma.telegramChat.deleteMany({ where: { botId: bot.telegramId } }),
    prisma.telegramBot.delete({ where: { id: bot.id } }),
  ]);
  return NextResponse.json(await present(result.id, null));
}
