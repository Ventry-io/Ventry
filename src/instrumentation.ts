export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const [{ formatReport, validateEnv }, { serverEnv }] = await Promise.all([import("@/env/validate"), import("@/env/server")]);
  const report = validateEnv("runtime");
  if (report.issues.length) {
    console.error(formatReport(report));
    // Never serve an invalid deployment. The dev server keeps running so that the report stays readable.
    if (process.env.NODE_ENV === "production") process.exit(1);
  }

  const flags = globalThis as { __telegramPolling?: boolean; __communicationDispatcher?: boolean };

  if (!flags.__communicationDispatcher) {
    flags.__communicationDispatcher = true;
    const { startDispatchScheduler } = await import("@/lib/communications/scheduler");
    startDispatchScheduler();
  }

  // Local dev only: Telegram cannot reach a webhook on localhost, so poll instead.
  if (!serverEnv.TELEGRAM_POLLING || process.env.NODE_ENV === "production" || flags.__telegramPolling) return;
  flags.__telegramPolling = true;
  const { pollOfficialBot } = await import("@/lib/telegram/polling");
  void pollOfficialBot();
}
