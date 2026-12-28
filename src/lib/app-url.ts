import { serverEnv } from "@/env/server";

/** Public base URL. One fallback chain for links in mails, Telegram and webhooks (#172.8). */
export const appUrl = () => serverEnv.BETTER_AUTH_URL || serverEnv.NEXTAUTH_URL || "https://local.dev:3443";
