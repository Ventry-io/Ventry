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
  const account = await prisma.telegramAccount.findUnique({ where: { userId: id }, select: { username: true, firstName: true, showOnProfile: true } });
  return NextResponse.json({ botUsername: officialBot()?.username ?? null, account });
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
  const token = await createLinkToken(id);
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
  await prisma.$transaction([
    prisma.telegramChat.deleteMany({ where: { userId: id, type: "PRIVATE" } }),
    prisma.telegramAccount.deleteMany({ where: { userId: id } }),
  ]);
  return NextResponse.json({ ok: true });
}
