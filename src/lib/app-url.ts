/** Public base URL. One fallback chain for links in mails, Telegram and webhooks (#172.8). */
export const appUrl = () => process.env.BETTER_AUTH_URL || process.env.NEXTAUTH_URL || "https://local.dev:3443";
