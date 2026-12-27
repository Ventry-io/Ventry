export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const flags = globalThis as { __telegramPolling?: boolean; __communicationDispatcher?: boolean };

  if (!flags.__communicationDispatcher) {
    flags.__communicationDispatcher = true;
    const { startDispatchScheduler } = await import("@/lib/communications/scheduler");
    startDispatchScheduler();
  }

  // Local dev only: Telegram cannot reach a webhook on localhost, so poll instead.
  if (process.env.TELEGRAM_POLLING !== "true" || process.env.NODE_ENV === "production" || flags.__telegramPolling) return;
  flags.__telegramPolling = true;
  const { pollOfficialBot } = await import("@/lib/telegram/polling");
  void pollOfficialBot();
}
