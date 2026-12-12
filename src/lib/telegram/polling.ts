import { officialBot } from "./bots";
import { telegram } from "./client";
import { TelegramError } from "./errors";
import { handleUpdate } from "./webhook";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Dev alternative to the webhook, which Telegram cannot reach on localhost: long-polls the official
 * bot and feeds updates into the same handler. Telegram refuses getUpdates while a webhook is set.
 * The offset acknowledges updates, so each one is handled once.
 */
// ponytail: official bot only; organization bots still need a public webhook URL. Add per-bot loops if local org-bot testing is needed.
export async function pollOfficialBot(signal?: AbortSignal) {
  const bot = officialBot();
  if (!bot) return console.warn("[telegram] TELEGRAM_POLLING is set, but the bot is not configured.");
  console.info(`[telegram] Polling updates for @${bot.username}`);
  let offset = 0;
  while (!signal?.aborted) {
    try {
      for (const update of await telegram.getUpdates(bot.token, offset)) {
        offset = update.update_id + 1;
        await handleUpdate(bot, update).catch((error) => console.error("[telegram] Update failed:", error));
      }
    } catch (error) {
      if (error instanceof TelegramError && (error.code === 409 || error.kind === "invalid_credentials")) {
        return console.error(`[telegram] Polling stopped: ${error.message}. For 409, remove the webhook (npm run telegram:webhook -- --delete) or stop the other poller.`);
      }
      console.warn("[telegram] Polling error, retrying:", error instanceof Error ? error.message : error);
      await sleep(5000);
    }
  }
}
