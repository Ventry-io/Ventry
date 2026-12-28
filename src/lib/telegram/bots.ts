import { serverEnv } from "@/env/server";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import type { TelegramBot } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma/prisma";

export type Bot = { key: string; telegramId: bigint; username: string; token: string; webhookSecret: string; organizationId: string | null };

export const BOT_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;
export const botIdFromToken = (token: string) => BigInt(token.split(":")[0]);

// ponytail: key derives from BETTER_AUTH_SECRET; rotating it orphans stored bot tokens (owners re-enter them). Add a dedicated key + re-encrypt job if rotation becomes routine.
const key = () => {
  if (!serverEnv.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set");
  return createHash("sha256").update(`telegram-bot-token:${serverEnv.BETTER_AUTH_SECRET}`).digest();
};

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

export function decryptSecret(box: string) {
  const [iv, tag, data] = box.split(".").map((part) => Buffer.from(part, "base64url"));
  // Pin the tag length: otherwise a truncated tag (down to 4 bytes) is accepted.
  const decipher = createDecipheriv("aes-256-gcm", key(), iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The platform-wide bot, configured via env. null when Telegram is not set up. */
export function officialBot(): Bot | null {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_BOT_USERNAME: username, TELEGRAM_WEBHOOK_SECRET: webhookSecret } = serverEnv;
  if (!token || !username || !webhookSecret || !BOT_TOKEN.test(token)) return null;
  return { key: "official", telegramId: botIdFromToken(token), username, token, webhookSecret, organizationId: null };
}

const toBot = (row: TelegramBot): Bot => ({
  key: row.id, telegramId: row.telegramId, username: row.username, token: decryptSecret(row.token), webhookSecret: row.webhookSecret, organizationId: row.organizationId,
});

/** Resolves the bot from the webhook path segment: "official" or a TelegramBot id. */
export async function getBot(key: string) {
  if (key === "official") return officialBot();
  const row = await prisma.telegramBot.findUnique({ where: { id: key } });
  return row && toBot(row);
}

export async function botByTelegramId(telegramId: bigint) {
  const official = officialBot();
  if (official?.telegramId === telegramId) return official;
  const row = await prisma.telegramBot.findUnique({ where: { telegramId } });
  return row && toBot(row);
}

/** Organization bot if one is set up, otherwise the official bot. */
export async function botForOrganization(organizationId?: string | null) {
  const row = organizationId ? await prisma.telegramBot.findUnique({ where: { organizationId } }) : null;
  return row ? toBot(row) : officialBot();
}

export { appUrl } from "@/lib/app-url";
export const webhookUrl = (key: string) => `${appUrl()}/api/webhooks/telegram/${key}`;
