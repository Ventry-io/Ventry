import { serverEnv } from "@/env/server";
import { genericOAuth } from "better-auth/plugins";
import { prisma } from "@/lib/prisma/prisma";
import { isPlaceholderEmail, placeholderEmail } from "@/lib/user/placeholder-email";

export const TELEGRAM_PROVIDER_ID = "telegram";

/** Bot API user id from Telegram's `id` claim (not `sub`), or null. */
function telegramUserId(claims: Record<string, unknown>) {
  const id = claims.id;
  return (typeof id === "number" && Number.isSafeInteger(id) && id > 0) || (typeof id === "string" && /^\d{1,20}$/.test(id))
    ? String(id)
    : null;
}

const claimsOf = (idToken: string | null | undefined): Record<string, unknown> => {
  try {
    return JSON.parse(Buffer.from(idToken?.split(".")[1] ?? "", "base64url").toString());
  } catch {
    return {};
  }
};
const str = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/**
 * Telegram ID tokens carry no email. A Telegram id already proven via the bot (/start) or an earlier Telegram login
 * resolves to that Ventry user's email, so Better Auth signs them in or links the account. Anyone else signs up with a
 * placeholder email and must add a real one in onboarding (/complete-profile).
 * Only called after Better Auth verified the ID token against Telegram's JWKS (requireIdTokenVerification).
 */
export async function telegramUserInfo(tokens: { idToken?: string }) {
  if (!tokens.idToken) return null;
  const claims = claimsOf(tokens.idToken);
  const id = telegramUserId(claims);
  if (!id) return null;
  const account = await prisma.telegramAccount.findUnique({ where: { telegramId: BigInt(id) }, select: { user: { select: { email: true } } } });
  return {
    id,
    sub: claims.sub as string,
    name: str(claims.name) ?? str(claims.preferred_username) ?? "Telegram user",
    image: str(claims.picture),
    email: account?.user.email ?? placeholderEmail(id),
    // Placeholders stay unverified: change-email then verifies the real address before replacing it.
    emailVerified: Boolean(account),
  };
}

/** First Telegram login of a user: record the proven identity and the private chat the bot may now write to. */
export async function onTelegramAccountCreated(account: { userId: string; accountId: string; idToken?: string | null }) {
  const claims = claimsOf(account.idToken);
  const telegramId = BigInt(account.accountId);
  await prisma.telegramAccount.createMany({
    data: [{ userId: account.userId, telegramId, username: str(claims.preferred_username) ?? null, firstName: str(claims.given_name) ?? str(claims.name) ?? null }],
    skipDuplicates: true,
  });
  // The user may already be connected with a different Telegram account; never attach this chat to them then.
  const owner = await prisma.telegramAccount.findUnique({ where: { telegramId }, select: { userId: true } });
  const botId = serverEnv.TELEGRAM_LOGIN_CLIENT_ID;
  if (owner?.userId !== account.userId || !botId) return;
  // ponytail: assumes the user kept "allow messages" (telegram:bot_access) ticked; if not, the first send gets a 403 and
  // the chat flips to canPost=false. Read the granted scope from the token response if that turns out noisy.
  await prisma.telegramChat.createMany({
    data: [{ botId: BigInt(botId), chatId: telegramId, type: "PRIVATE", userId: account.userId, canPost: true }],
    skipDuplicates: true,
  });
}

/**
 * True when a /verify-email update swaps a Telegram placeholder for the address whose link was just clicked. Better Auth's
 * change-email-verification keeps the placeholder's emailVerified=false although the click proves the new address.
 * Better Auth verifies the token's signature before the update runs, so its payload can be trusted here. Every other
 * /verify-email update (e.g. the legacy flow, which writes emailVerified=false before mailing a link) is left alone.
 */
export function provesPlaceholderReplacement(data: { email?: unknown }, token: unknown) {
  if (typeof token !== "string" || typeof data.email !== "string") return false;
  const payload = claimsOf(token);
  return payload.requestType === "change-email-verification"
    && isPlaceholderEmail(str(payload.email))
    && !isPlaceholderEmail(data.email)
    && payload.updateTo === data.email.toLowerCase();
}

/** "Continue with Telegram" (OIDC sign-in and sign-up). Off unless the BotFather Login Widget client id and secret are configured. */
export function telegramLoginPlugins() {
  const clientId = serverEnv.TELEGRAM_LOGIN_CLIENT_ID;
  const clientSecret = serverEnv.TELEGRAM_LOGIN_CLIENT_SECRET;
  if (!clientId || !clientSecret) return [];
  return [genericOAuth({
    config: [{
      providerId: TELEGRAM_PROVIDER_ID,
      discoveryUrl: "https://oauth.telegram.org/.well-known/openid-configuration",
      clientId,
      clientSecret,
      // bot_access lets the login bot message the user without a separate /start.
      scopes: ["openid", "profile", "telegram:bot_access"],
      requireIdTokenVerification: true,
      disableProviderLogout: true,
      // Account.accountId = Bot API id, the same id TelegramAccount stores.
      accountSubject: ({ profile }) => String(profile.id),
      getUserInfo: telegramUserInfo,
      mapProfileToUser: (profile) => ({ oauthLegalNameSuggestion: str(profile.name) }),
    }],
  })];
}

export const telegramLoginEnabled = () => telegramLoginPlugins().length > 0;
