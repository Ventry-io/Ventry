export async function register() {
  // Local dev only: Telegram cannot reach a webhook on localhost, so poll instead.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.TELEGRAM_POLLING !== "true" || process.env.NODE_ENV === "production") return;
  const flags = globalThis as { __telegramPolling?: boolean };
  if (flags.__telegramPolling) return;
  flags.__telegramPolling = true;
  const { pollOfficialBot } = await import("@/lib/telegram/polling");
  void pollOfficialBot();
}
