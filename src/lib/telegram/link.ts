import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma/prisma";

const PREFIX = "telegram-link:";
export const LINK_TTL_MS = 10 * 60_000;

/** One-time code for the bot's /start deep link (t.me/<bot>?start=<code>). Replaces older codes of the user. */
export async function createLinkToken(userId: string) {
  const token = randomBytes(24).toString("base64url");
  await prisma.verification.deleteMany({ where: { identifier: { startsWith: PREFIX }, value: userId } });
  await prisma.verification.create({ data: { identifier: PREFIX + token, value: userId, expiresAt: new Date(Date.now() + LINK_TTL_MS) } });
  return token;
}

/** Returns the user id for a valid code and deletes it; the conditional delete makes concurrent use single-shot. */
export async function consumeLinkToken(token: string) {
  const row = await prisma.verification.findFirst({ where: { identifier: PREFIX + token } });
  if (!row) return null;
  const { count } = await prisma.verification.deleteMany({ where: { id: row.id } });
  return count && row.expiresAt > new Date() ? row.value : null;
}
