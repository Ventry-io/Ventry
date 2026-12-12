import { type NextRequest, NextResponse } from "next/server";
import type { Update } from "grammy/types";
import { claimOnce, releaseClaim } from "@/lib/redis";
import { getBot, safeEqual } from "@/lib/telegram/bots";
import { handleUpdate } from "@/lib/telegram/webhook";

/** Telegram redelivers an update until it gets a 2xx; a day covers its retry window. */
const DEDUPE_TTL_SECONDS = 24 * 60 * 60;

// POST /api/webhooks/telegram/[bot] - Bot API updates for the official bot ("official") or an organization bot (TelegramBot id).
export async function POST(req: NextRequest, { params }: { params: Promise<{ bot: string }> }) {
  const bot = await getBot((await params).bot);
  const secret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!bot || !safeEqual(secret, bot.webhookSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let update: Update;
  try {
    update = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!Number.isSafeInteger(update?.update_id)) return NextResponse.json({ error: "Invalid update" }, { status: 400 });

  // update_id is unique per bot, so the key includes the bot.
  const key = `telegram:update:${bot.telegramId}:${update.update_id}`;
  if (!(await claimOnce(key, DEDUPE_TTL_SECONDS))) return NextResponse.json({ ok: true, duplicate: true });
  try {
    await handleUpdate(bot, update);
  } catch (error) {
    await releaseClaim(key); // let Telegram's retry through
    console.error("Telegram update failed:", error);
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
