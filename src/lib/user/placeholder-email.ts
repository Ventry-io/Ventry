// Telegram sign-ups have no email until onboarding. `.invalid` (RFC 2606) can never be registered or delivered.
const DOMAIN = "telegram.invalid";

export const placeholderEmail = (telegramId: string) => `tg-${telegramId}@${DOMAIN}`;
export const isPlaceholderEmail = (email: string | null | undefined) => Boolean(email?.toLowerCase().endsWith(`@${DOMAIN}`));
