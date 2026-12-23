import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";
import { botForOrganization, officialBot } from "@/lib/telegram/bots";
import { createLinkToken, LINK_TTL_MS } from "@/lib/telegram/link";

const connectSchema = z.object({ organizationId: z.string().min(1).max(64).optional() }).strict();
const settingsSchema = z.object({ showOnProfile: z.boolean() }).strict();

async function userId() {
  return (await getSession())?.user?.id ?? null;
}
const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

// GET /api/user/telegram - connection status. Groups/channels are managed in the organization admin.
export async function GET() {
  const id = await userId();
  if (!id) return unauthorized();
  const official = officialBot();
  const account = await prisma.telegramAccount.findUnique({ where: { userId: id }, select: { username: true, firstName: true, showOnProfile: true } });
  return NextResponse.json({ botUsername: official?.username ?? null, account, needsReconnect: Boolean(account) && !(await hasLiveChat(id, official?.telegramId)) });
}

/**
 * False once every private chat of the user belongs to a bot that is gone, i.e. the official bot was replaced
 * (new token for a different bot). Messages only go out through current bots, so the user must /start again.
 */
async function hasLiveChat(userId: string, officialId: bigint | undefined) {
  const botIds = (await prisma.telegramChat.findMany({ where: { userId, type: "PRIVATE" }, select: { botId: true } })).map(chat => chat.botId);
  if (officialId !== undefined && botIds.includes(officialId)) return true;
  return botIds.length > 0 && (await prisma.telegramBot.count({ where: { telegramId: { in: botIds } } })) > 0;
}

// POST /api/user/telegram - creates a one-time /start deep link for the official bot or an organization's bot.
export async function POST(req: NextRequest) {
  const id = await userId();
  if (!id) return unauthorized();
  const parsed = connectSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { organizationId } = parsed.data;

  const bot = await botForOrganization(organizationId);
  if (!bot || (organizationId && bot.organizationId !== organizationId)) {
    return NextResponse.json({ error: organizationId ? "This organization has no Telegram bot" : "Telegram is not configured" }, { status: 404 });
  }
  const token = await createLinkToken(id, bot.key);
  return NextResponse.json({ url: `https://t.me/${bot.username}?start=${token}`, expiresAt: new Date(Date.now() + LINK_TTL_MS) });
}

// PATCH /api/user/telegram - privacy setting for the verified profile badge.
export async function PATCH(req: NextRequest) {
  const id = await userId();
  if (!id) return unauthorized();
  const parsed = settingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { count } = await prisma.telegramAccount.updateMany({ where: { userId: id }, data: parsed.data });
  if (!count) return NextResponse.json({ error: "Telegram is not connected" }, { status: 404 });
  return NextResponse.json(parsed.data);
}

// DELETE /api/user/telegram - disconnects Telegram and its private chats.
export async function DELETE() {
  const id = await userId();
  if (!id) return unauthorized();
  // Disconnecting also removes Telegram sign-in. Same rule as the unlink-account hook in auth.ts: never take away a
  // user's only way in, which for Telegram sign-ups without a password is exactly this.
  const accounts = await prisma.account.findMany({ where: { userId: id }, select: { providerId: true, password: true } });
  if (accounts.some(account => account.providerId === "telegram") && !accounts.some(account => account.providerId === "credential" && account.password)) {
    return NextResponse.json({ error: "Set an email password before disconnecting Telegram, otherwise you can no longer sign in." }, { status: 409 });
  }
  await prisma.$transaction([
    prisma.telegramChat.deleteMany({ where: { userId: id, type: "PRIVATE" } }),
    prisma.telegramAccount.deleteMany({ where: { userId: id } }),
    // The Telegram login identity goes with the connection.
    prisma.account.deleteMany({ where: { userId: id, providerId: "telegram" } }),
  ]);
  return NextResponse.json({ ok: true });
}
