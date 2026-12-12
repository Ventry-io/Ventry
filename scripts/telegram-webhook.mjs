#!/usr/bin/env node
// Registers the official bot's webhook: node scripts/telegram-webhook.mjs [--delete]
import "dotenv/config";

const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secret, BETTER_AUTH_URL: base } = process.env;
if (!token || !secret || !base) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and BETTER_AUTH_URL.");
  process.exit(1);
}
const params = process.argv.includes("--delete")
  ? ["deleteWebhook", {}]
  : ["setWebhook", { url: `${base}/api/webhooks/telegram/official`, secret_token: secret, allowed_updates: ["message", "my_chat_member"] }];
const response = await fetch(`https://api.telegram.org/bot${token}/${params[0]}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(params[1]),
});
const data = await response.json();
console.log(data);
process.exit(data.ok ? 0 : 1);
