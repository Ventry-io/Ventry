# Telegram integration

`src/lib/telegram/` is the only place that talks to the Bot API. It uses grammY (`Api` + `@grammyjs/auto-retry`)
as an internal client. Callers never see grammY types or errors, only Ventry's `TelegramError`.

| Module | Purpose |
|---|---|
| `send.ts` | `sendTelegramToUser`, `sendTelegramMessage`, `migrateChat` |
| `errors.ts` | `TelegramError` + classification |
| `delivery.ts` | `DeliveryPolicy`, `decideTelegramRetry`, `retryBackoffMs` |
| `client.ts` | grammY client per token (cache, timeouts, auto-retry). Internal |
| `webhook.ts`, `polling.ts` | Incoming updates (`/start` linking, groups/channels, migrations) |

## Dispatcher contract (#139)

### Sending

```ts
import { sendTelegramToUser } from "@/lib/telegram/send";

// Resolves to Telegram's message id, or null when the user has no reachable private chat
// (not connected, blocked the bot, or never started the organization's bot) -> SKIPPED.
const messageId = await sendTelegramToUser(userId, text, event.organizationId);
```

Plain text only (truncated to 4096 characters). Formatting comes later via entities (`@grammyjs/parse-mode`),
never via `parse_mode` strings, so organizer content needs no escaping.

### Errors

Failures throw `TelegramError` (`kind`, `code`, `description`, `retryAfterSeconds`, `migrateToChatId`,
`definitelyNotDelivered`). It holds no request payload and no original error, so logging or serializing it
never leaks the bot token or message text. Non-Telegram errors (DB, bugs) pass through unchanged.

| `kind` | Delivered? | Handled inside the Telegram module |
|---|---|---|
| `rate_limited` | no | waits ≤ 10 s are retried inline (max. 2×); longer waits reach the dispatcher |
| `recipient_unreachable` | no | chat set to `canPost=false` (blocked, kicked, chat gone, no post rights) |
| `invalid_request` | no | nothing; message or payload rejected (e.g. too long) |
| `invalid_credentials` | no | nothing; bot token revoked. Organization owner must re-enter it |
| `chat_migrated` | no | new chat id stored, message resent once. Only surfaces if the resend migrates again |
| `delivery_unknown` | **unclear** | nothing; 5xx, timeout or network error. Telegram may have delivered it |

### Retry decision

```ts
import { decideTelegramRetry, defaultDeliveryPolicy } from "@/lib/telegram/delivery";
import { TelegramError } from "@/lib/telegram/errors";

catch (error) {
  if (!(error instanceof TelegramError)) throw error; // existing generic retry path
  const decision = decideTelegramRetry(error, {
    policy: campaign.deliveryPolicy ?? defaultDeliveryPolicy(campaign.category),
    attempt: delivery.attempts + 1, // attempts made, including this one
    maxAttempts: MAX_ATTEMPTS,
  });
  // retry       -> status PENDING, nextAttemptAt = now + decision.delayMs
  // fail        -> status FAILED, lastError = decision.reason
  // unconfirmed -> status UNCONFIRMED (new): may have arrived, never resend
}
```

- `AT_MOST_ONCE` (default for `MARKETING`): unclear deliveries become `unconfirmed`, no resend, no duplicates.
- `AT_LEAST_ONCE` (default for `TRANSACTIONAL`): unclear deliveries are resent with backoff (1 min, 5 min,
  25 min, capped at 2 h) until `maxAttempts`, then `unconfirmed`. Duplicates are possible.
- The policy is a parameter, not derived inside the module. A per-campaign `deliveryPolicy` column can override
  the category default later.

Wired in #139: `TELEGRAM` channel and `UNCONFIRMED` status (`src/lib/communications/dispatcher.ts`). The dispatcher
adds no retry layer around Telegram calls.

### Event updates

`createNotification(..., type EVENT)` also sends the notice to the user's Telegram chat (fire-and-forget,
organization bot of the linked event preferred). Campaign in-app deliveries pass `{ telegram: false }` so a
campaign sent via both channels arrives only once on Telegram.

### Timing

| Value | Where | Why |
|---|---|---|
| 10 s | `REQUEST_TIMEOUT_SECONDS` | per Bot API request, also applies to `getUpdates` |
| 8 s | `LONG_POLL_SECONDS` | dev polling stays below the request timeout |
| ≤ 50 s | `MAX_CALL_DURATION_MS` | one call incl. inline 429 retries; far below `STALE_LOCK_MS` (10 min) |

5xx and network errors are never retried by auto-retry (`rethrowInternalServerErrors`, `rethrowHttpErrors`),
because `sendMessage` is not idempotent. auto-retry passes chat-migration errors through unchanged, so the
`rethrowChatMigrationErrors` option is unnecessary (it does not exist in `@grammyjs/auto-retry` 2.0.2).

## Bots and tokens

- Official bot from env (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`); organization
  bots stored AES-GCM encrypted in `TelegramBot`.
- Client cache: at most 50 clients, 15 min lifetime, keyed by token hash. Replacing or deleting an organization
  bot calls `forgetToken`. A rotated token of the same bot keeps its webhook; a different bot's webhook and chats
  are removed.
- grammY keeps `sensitiveLogs` off; `TelegramError` never carries the wrapped network error.

## Incoming updates

- Webhook: `POST /api/webhooks/telegram/{official|<TelegramBot id>}`, checked against the per-bot secret header.
- Deduplicated per bot and `update_id` in Redis for 24 h. On failure the claim is released and Telegram retries.
  Without Redis it fails open (a duplicate `/start` only causes a spurious "link expired" reply).
- Local dev: `TELEGRAM_POLLING=true` long-polls the official bot (only while no webhook is set).
- Group to supergroup upgrades (`migrate_to_chat_id` / `migrate_from_chat_id`) update the stored chat.

## Telegram Login

`src/lib/auth/telegram-login.ts`: Telegram OIDC (`oauth.telegram.org`) via Better Auth `genericOAuth`, provider id
`telegram`. On when `TELEGRAM_LOGIN_CLIENT_ID` and `TELEGRAM_LOGIN_CLIENT_SECRET` are set. Setup: @BotFather
mini app > bot > Login Widget, Allowed URLs = site origin + `<BETTER_AUTH_URL>/api/auth/callback/telegram`.

- Sign-in and sign-up ("Continue with Telegram" on /login and /register). The ID token has no email:
  - Known Telegram id (bot `/start` or earlier Telegram login): `getUserInfo` returns that user's email, so Better Auth
    signs in or links.
  - Unknown id: new user with placeholder `tg-<id>@telegram.invalid` (`src/lib/user/placeholder-email.ts`),
    `emailVerified=false`. `/complete-profile` shows `AddEmailStep` before anything else, and event registration
    redirects there. `changeEmail` mails a link to the real address; only the click swaps it in. The `user.update`
    hook then sets `emailVerified=true` (Better Auth would keep the placeholder's `false`).
  - `sendMail` refuses placeholder addresses; the sign-up verification mail is skipped for them.
  - An existing Ventry user who never connected Telegram gets a second account this way. `AddEmailStep` tells them to
    use their existing account if the address is taken (Better Auth silently sends nothing then).
- First Telegram login (`account.create` hook) creates `TelegramAccount` and, via scope `telegram:bot_access`, a
  `PRIVATE` `TelegramChat` for the login bot (`TELEGRAM_LOGIN_CLIENT_ID`), so updates work without `/start`. If the
  user unticked "allow messages", the first send fails with 403 and the chat flips to `canPost=false`.
- `Account.accountId` is the Bot API id (`accountSubject`), not the OIDC `sub`.
- Disconnecting Telegram or switching to another Telegram account deletes the `telegram` `Account` row, so an old
  identity cannot keep signing in.
- ID tokens are verified against Telegram's JWKS with nonce binding (`requireIdTokenVerification`). Client-submitted
  ID tokens (`signIn.social({ idToken })`) are rejected in the auth `before` hook; only the redirect flow is allowed.
