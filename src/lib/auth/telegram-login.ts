import { genericOAuth } from "better-auth/plugins";
import { prisma } from "@/lib/prisma/prisma";

export const TELEGRAM_PROVIDER_ID = "telegram";

/** Bot API user id from Telegram's `id` claim (not `sub`), or null. */
function telegramUserId(claims: Record<string, unknown>) {
  const id = claims.id;
  return (typeof id === "number" && Number.isSafeInteger(id) && id > 0) || (typeof id === "string" && /^\d{1,20}$/.test(id))
    ? String(id)
    : null;
}

/**
 * Telegram ID tokens carry no email, so sign-in resolves the Ventry user through the TelegramAccount proven via the
 * bot's /start link and hands Better Auth that user's email. Unconnected Telegram users get null, i.e. no sign-up.
 * Only called after Better Auth verified the ID token against Telegram's JWKS (requireIdTokenVerification).
 */
export async function telegramUserInfo(tokens: { idToken?: string }) {
  if (!tokens.idToken) return null;
  const claims = JSON.parse(Buffer.from(tokens.idToken.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>;
  const id = telegramUserId(claims);
  if (!id) return null;
  const account = await prisma.telegramAccount.findUnique({ where: { telegramId: BigInt(id) }, select: { user: { select: { email: true } } } });
  if (!account) return null;
  return {
    id,
    sub: claims.sub as string,
    name: typeof claims.name === "string" ? claims.name : undefined,
    image: typeof claims.picture === "string" ? claims.picture : undefined,
    email: account.user.email,
    emailVerified: true,
  };
}

/** "Sign in with Telegram" (OIDC). Off unless the BotFather Login Widget client id and secret are configured. */
export function telegramLoginPlugins() {
  const clientId = process.env.TELEGRAM_LOGIN_CLIENT_ID;
  const clientSecret = process.env.TELEGRAM_LOGIN_CLIENT_SECRET;
  if (!clientId || !clientSecret) return [];
  return [genericOAuth({
    config: [{
      providerId: TELEGRAM_PROVIDER_ID,
      discoveryUrl: "https://oauth.telegram.org/.well-known/openid-configuration",
      clientId,
      clientSecret,
      scopes: ["openid", "profile"],
      requireIdTokenVerification: true,
      disableSignUp: true,
      disableProviderLogout: true,
      // Account.accountId = Bot API id, the same id TelegramAccount stores.
      accountSubject: ({ profile }) => String(profile.id),
      getUserInfo: telegramUserInfo,
    }],
  })];
}

export const telegramLoginEnabled = () => telegramLoginPlugins().length > 0;
