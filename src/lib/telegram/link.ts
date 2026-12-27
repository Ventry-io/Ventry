import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma/prisma";

const PREFIX = "telegram-link:";
export const LINK_TTL_MS = 10 * 60_000;

// Codes are bound to the bot that issued the link: an organization's bot owner holds its token, can read the victim's
// /start <code> and must not be able to redeem it on another bot (account takeover via the official bot).
const identifier = (botKey: string, token: string) => `${PREFIX}${botKey}:${token}`;

/** One-time code for the bot's /start deep link (t.me/<bot>?start=<code>). Replaces older codes of the user. */
export async function createLinkToken(userId: string, botKey: string) {
  const token = randomBytes(24).toString("base64url");
  await prisma.verification.deleteMany({ where: { identifier: { startsWith: PREFIX }, value: userId } });
  await prisma.verification.create({ data: { identifier: identifier(botKey, token), value: userId, expiresAt: new Date(Date.now() + LINK_TTL_MS) } });
  return token;
}

/** Returns the user id for a valid code and deletes it; the conditional delete makes concurrent use single-shot. */
export async function consumeLinkToken(token: string, botKey: string) {
  const row = await prisma.verification.findFirst({ where: { identifier: identifier(botKey, token) } });
  if (!row) return null;
  const { count } = await prisma.verification.deleteMany({ where: { id: row.id } });
  return count && row.expiresAt > new Date() ? row.value : null;
}
