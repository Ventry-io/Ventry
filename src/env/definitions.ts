import { z } from "zod";

/**
 * The one list of environment variables. Templates, validation and the typed accessors all come from here.
 * A new runtime variable needs a section, a description and a schema. Then run `npm run env:generate`. See docs/environment.md.
 *
 * This file is bundled into the deployment validator, so it must not import application code.
 */
export const APP_ENVS = ["local", "development", "staging", "production", "test"] as const;
export type AppEnv = (typeof APP_ENVS)[number];
export type Phase = "build" | "runtime";
/** The environments that have a generated template. */
export type TemplateEnv = "local" | "development" | "production";

export const DEPLOYED: readonly AppEnv[] = ["development", "staging", "production"];
const CONFIGURED: readonly AppEnv[] = ["local", ...DEPLOYED];

export type Context = { appEnv: AppEnv; get: (name: string) => string | undefined };
type Condition = { text: string; test: (context: Context) => boolean };

export type Definition = {
  section: Section;
  description: string;
  /** Checks the format and converts the string. Its messages must never contain the value. */
  schema: z.ZodType<unknown, string>;
  /** Where the value is read. Defaults to runtime. An empty list marks variables for local command line tools. */
  phases?: readonly Phase[];
  /** Defaults to every environment. Limits the templates that list the variable and where it may be set. */
  environments?: readonly AppEnv[];
  requiredIn?: readonly AppEnv[];
  requiredWhen?: Condition;
  /** Extra rule for a set value. Returns the reason for the rejection, without the value. */
  check?: (value: string, context: Context) => string | null;
  default?: string;
  /** Template value. Falls back to the default. Never a real credential. */
  example?: string | Record<TemplateEnv, string>;
  /** Lists the variable as a comment in the templates. */
  commented?: boolean;
};

export const SECTIONS = {
  app: "Application",
  auth: "Authentication",
  data: "Database and Redis",
  turnstile: "Cloudflare Turnstile for login and registration. Changes take effect after a restart, without a new image.",
  oauth: "Optional OAuth providers. Register the callback URL for this host with each provider.",
  proxy: "OAuth proxy for PR previews (docs/pr-previews.md)",
  jwt: "Legacy JWT settings (optional)",
  mail: "SMTP for verification, password resets and notifications",
  communications: "Outbox dispatcher",
  storage: "Optional private media storage",
  payments: "Optional Stripe payments. Use test keys outside production.",
  misc: "Community GIF search and health check",
  telegram: "Optional Telegram bot and Telegram login (docs/telegram.md)",
  push: "Optional companion push notifications. Generate the keys once with npx web-push generate-vapid-keys.",
  build: "Public build settings. CI passes them as Docker build arguments, so they have no effect in a deployed env file.",
  tools: "Local tools only",
} as const;
export type Section = keyof typeof SECTIONS;

/** Template and tutorial values that no deployed environment may use, for any variable. */
const PLACEHOLDERS = new Set([
  "build-placeholder", "placeholder", "test-secret", "secret", "changeme", "change-me", "change_me", "replaceme", "replace-me", "replace_me", "todo",
]);
export const isPlaceholder = (value: string) => PLACEHOLDERS.has(value.trim().toLowerCase());

const text = z.string();
const integer = z.string().regex(/^\d{1,15}$/, "must be a whole number of 0 or more").transform(Number);
const positive = z.string().regex(/^[1-9]\d{0,14}$/, "must be a whole number of 1 or more").transform(Number);
const percent = z.string().regex(/^\d{1,3}(\.\d+)?$/, "must be a number from 0 to 100").transform(Number)
  .refine((value) => value <= 100, "must be a number from 0 to 100");
const flag = z.enum(["true", "false"], "must be exactly true or false").transform((value) => value === "true");
const hasProtocol = (value: string, protocols: string[]) => URL.canParse(value) && protocols.includes(new URL(value).protocol);
const url = z.string().refine((value) => hasProtocol(value, ["https:", "http:"]), "must be an http or https URL");
const databaseUrl = z.string().refine(
  (value) => hasProtocol(value, ["postgresql:", "postgres:", "prisma:", "prisma+postgres:"]), "must be a PostgreSQL or Prisma URL");
const redisUrl = z.string().refine((value) => hasProtocol(value, ["redis:", "rediss:"]), "must be a redis or rediss URL");
const splitList = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
const list = z.string().transform(splitList);
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const hostnames = z.string().transform(splitList)
  .refine((items) => items.length > 0 && items.every((item) => HOSTNAME.test(item)),
    "must be a comma-separated list of lowercase hostnames without scheme, port, path or wildcard");

const isDeployed = ({ appEnv }: Context) => DEPLOYED.includes(appEnv);
const httpsWhenDeployed = (value: string, context: Context) =>
  isDeployed(context) && !hasProtocol(value, ["https:"]) ? "must use https in a deployed environment" : null;
/** "Set together" rule: required as soon as one of the others is set. */
const requiredWith = (...names: string[]): Condition => ({
  text: `Required when ${names.join(" or ")} is set.`,
  test: ({ get }) => names.some((name) => get(name) !== undefined),
});
const whenTurnstileEnabled: Condition = {
  text: "Required when TURNSTILE_ENABLED=true.",
  test: ({ get }) => get("TURNSTILE_ENABLED") === "true",
};
const origin = (value: string | undefined) => (value && URL.canParse(value) ? new URL(value).origin : null);
/** Previews sign in through the callback host, which alone holds the provider secrets. */
const usesRemoteCallbackHost = ({ get }: Context) => {
  const host = origin(get("OAUTH_PROXY_PRODUCTION_URL"));
  return host !== null && host !== origin(get("BETTER_AUTH_URL"));
};
const providerSecret = (id: string): Condition => ({
  text: `Required when ${id} is set, except on previews that use OAUTH_PROXY_PRODUCTION_URL.`,
  test: (context) => context.get(id) !== undefined && !usesRemoteCallbackHost(context),
});

const byHost = (path = "") => ({
  local: `https://local.dev:3443${path}`,
  development: `https://dev-ventry.m-loeffler.de${path}`,
  production: `https://ventry.m-loeffler.de${path}`,
});
const publicBuild = { section: "build", phases: ["build"], commented: true } as const;
const tool = { section: "tools", phases: [], environments: ["local"], schema: text } as const;

export const definitions = {
  APP_ENV: {
    section: "app", phases: ["build", "runtime"], requiredIn: APP_ENVS,
    description: "Deployment identity: local, development, staging, production or test. NODE_ENV stays production in every deployed container.",
    schema: z.enum(APP_ENVS, `must be one of ${APP_ENVS.join(", ")}`),
    example: { local: "local", development: "development", production: "production" },
  },
  BETTER_AUTH_URL: {
    section: "auth", phases: ["build", "runtime"], requiredIn: CONFIGURED,
    description: "Public URL of this deployment.",
    schema: url, check: httpsWhenDeployed, example: byHost(),
  },
  BETTER_AUTH_TRUSTED_ORIGINS: {
    section: "auth", description: "Additional trusted origins, separated by commas.", schema: list, example: byHost(),
    check: (value) =>
      splitList(value).every((item) => hasProtocol(item, ["https:", "http:"])) ? null : "must be a comma-separated list of http or https URLs",
  },
  BETTER_AUTH_SECRET: {
    section: "auth", requiredIn: CONFIGURED,
    description: "Generate it once per environment with openssl rand -hex 32. Changing it ends all sessions and invalidates ticket QR codes and stored bot tokens.",
    schema: text,
  },
  NEXTAUTH_URL: {
    section: "auth", commented: true, description: "Legacy fallback for BETTER_AUTH_URL.", schema: url,
  },
  DEV_URL: { section: "auth", commented: true, description: "Legacy trusted origin. Prefer BETTER_AUTH_TRUSTED_ORIGINS.", schema: url },
  PROD_URL: { section: "auth", commented: true, description: "Legacy trusted origin. Prefer BETTER_AUTH_TRUSTED_ORIGINS.", schema: url },
  PROD_AUTH_URL: { section: "auth", commented: true, description: "Legacy trusted origin. Prefer BETTER_AUTH_TRUSTED_ORIGINS.", schema: url },

  DATABASE_URL: {
    section: "data", requiredIn: CONFIGURED,
    description: "PostgreSQL connection for the application and the Prisma CLI.",
    schema: databaseUrl,
    check: (value, context) => (isDeployed(context) && value.toLowerCase().includes("user:password@db-host") ? "is still the template placeholder" : null),
    example: {
      local: "postgresql://prisma:prisma@127.0.0.1:5433/ventry",
      development: "postgresql://user:password@db-host:5432/ventry?schema=dev",
      production: "postgresql://user:password@db-host:5432/ventry?schema=public",
    },
  },
  REDIS_URL: {
    section: "data", description: "Product stock and live notifications. The app falls back to a single-process mode without it.",
    schema: redisUrl, example: { local: "redis://127.0.0.1:6380", development: "redis://redis:6379", production: "redis://redis:6379" },
  },
  DATABASE_POOL_MAX: {
    section: "data", description: "Direct PostgreSQL connections per Venuva process.", schema: positive, default: "10",
  },

  TURNSTILE_ENABLED: {
    section: "turnstile", requiredIn: CONFIGURED,
    description: "Set to true or false. Without a valid value, the server rejects login and registration.",
    schema: flag, example: { local: "false", development: "true", production: "true" },
  },
  TURNSTILE_SITE_KEY: {
    section: "turnstile", requiredWhen: whenTurnstileEnabled,
    description: "Public widget key. The server passes it to the login and registration pages.", schema: text,
  },
  TURNSTILE_SECRET_KEY: {
    section: "turnstile", requiredWhen: whenTurnstileEnabled, description: "Secret key for the server-side check.", schema: text,
  },
  TURNSTILE_HOSTNAMES: {
    section: "turnstile", requiredWhen: whenTurnstileEnabled,
    description: "Accepted hostnames, separated by commas and matched exactly, such as example.org,www.example.org. Cloudflare test keys report example.com.",
    schema: hostnames,
    example: { local: "", development: "dev-ventry.m-loeffler.de", production: "ventry.m-loeffler.de" },
  },

  GOOGLE_CLIENT_ID: { section: "oauth", description: "Google client ID.", schema: text, requiredWhen: requiredWith("GOOGLE_CLIENT_SECRET") },
  GOOGLE_CLIENT_SECRET: { section: "oauth", description: "Google client secret.", schema: text, requiredWhen: providerSecret("GOOGLE_CLIENT_ID") },
  GITHUB_CLIENT_ID: { section: "oauth", description: "GitHub client ID.", schema: text, requiredWhen: requiredWith("GITHUB_CLIENT_SECRET") },
  GITHUB_CLIENT_SECRET: { section: "oauth", description: "GitHub client secret.", schema: text, requiredWhen: providerSecret("GITHUB_CLIENT_ID") },

  OAUTH_PROXY_SECRET: {
    section: "proxy", environments: ["development", "staging"],
    description: "Shared by the staging callback host and its previews. Use a separate secret of at least 32 characters.",
    // The length is a check, not part of the schema: getOAuthProxyConfig must see a bad value and throw.
    schema: text,
    requiredWhen: requiredWith("OAUTH_PROXY_PRODUCTION_URL"),
    check: (value, { get }) => value.trim().length < 32 ? "must have at least 32 characters"
      : value.trim() === get("BETTER_AUTH_SECRET")?.trim() ? "must differ from BETTER_AUTH_SECRET" : null,
  },
  OAUTH_PROXY_PRODUCTION_URL: {
    section: "proxy", environments: ["development", "staging"], commented: true,
    description: "Previews only: https URL of the callback host registered with the OAuth providers.",
    schema: text, check: (value) => (hasProtocol(value, ["https:"]) ? null : "must be an https URL"),
  },

  JWT_PRIVATE_KEY: { section: "jwt", description: "PEM key with escaped newlines.", schema: text, requiredWhen: requiredWith("JWT_PUBLIC_KEY") },
  JWT_PUBLIC_KEY: { section: "jwt", description: "PEM key with escaped newlines.", schema: text, requiredWhen: requiredWith("JWT_PRIVATE_KEY") },
  JWT_ISSUER: { section: "jwt", description: "Token issuer.", schema: text, example: byHost() },
  JWT_AUDIENCE: { section: "jwt", description: "Token audience.", schema: text, example: byHost() },

  SMTP_HOST: { section: "mail", description: "Mail server. The app cannot send mail without it.", schema: text, requiredWhen: requiredWith("SMTP_USER") },
  SMTP_PORT: { section: "mail", description: "Mail server port, usually 465 for TLS or 587 for STARTTLS.", schema: positive, default: "587", example: "465" },
  SMTP_USER: { section: "mail", description: "Mail account.", schema: text, requiredWhen: requiredWith("SMTP_PASS") },
  SMTP_PASS: { section: "mail", description: "Mail account password.", schema: text, requiredWhen: requiredWith("SMTP_USER") },
  SMTP_SECURE: { section: "mail", description: "Use true for TLS on port 465 and false for STARTTLS on port 587.", schema: flag, default: "false", example: "true" },
  SMTP_REJECT_UNAUTHORIZED: { section: "mail", description: "Verify the mail server certificate.", schema: flag, default: "true" },
  SMTP_FROM: {
    section: "mail", description: "Sender address.", schema: text, requiredWhen: requiredWith("SMTP_HOST"),
    example: {
      local: "Ventry no-reply <no-reply@example.test>",
      development: "Ventry no-reply <ventry@m-loeffler.de>",
      production: "Ventry no-reply <ventry@m-loeffler.de>",
    },
  },
  SUPPORT_EMAIL: { section: "mail", description: "Support contact shown to organizers.", schema: text },

  COMMUNICATIONS_DISPATCH_INTERVAL_MS: {
    section: "communications", description: "Pause between dispatcher runs in milliseconds. 0 turns the internal schedule off.",
    schema: integer, default: "60000",
  },
  COMMUNICATIONS_CRON_SECRET: {
    section: "communications", description: "Bearer secret for POST /api/communications/dispatch.", schema: text,
    requiredWhen: {
      text: "Required when COMMUNICATIONS_DISPATCH_INTERVAL_MS=0.",
      test: ({ get }) => /^0+$/.test(get("COMMUNICATIONS_DISPATCH_INTERVAL_MS") ?? ""),
    },
  },
  COMMUNICATION_SEND_DELAY_MS: {
    section: "communications", description: "Pause between two emails in milliseconds.", schema: integer, default: "200",
  },

  SUPABASE_URL: { section: "storage", description: "Supabase project URL.", schema: url, requiredWhen: requiredWith("SUPABASE_API_KEY") },
  SUPABASE_API_KEY: { section: "storage", description: "Server key for both buckets.", schema: text, requiredWhen: requiredWith("SUPABASE_URL") },
  SUPABASE_PUBLISHABLE_KEY: { section: "storage", description: "Publishable key. The app does not read it at the moment.", schema: text },
  SUPABASE_BUCKET_ID: {
    section: "storage", description: "Bucket for profile pictures.", schema: text, requiredWhen: requiredWith("SUPABASE_URL"),
    example: "Ventry Profile Pictures",
  },
  SUPABASE_BANNERS_BUCKET_ID: { section: "storage", description: "Bucket for event banners.", schema: text, default: "banners" },

  STRIPE_SECRET_KEY: { section: "payments", description: "Stripe server key.", schema: text, requiredWhen: requiredWith("STRIPE_WEBHOOK_SECRET") },
  STRIPE_WEBHOOK_SECRET: {
    section: "payments", description: "Signing secret of the webhook endpoint.", schema: text,
    requiredWhen: {
      text: "Required in production when STRIPE_SECRET_KEY is set.",
      test: ({ appEnv, get }) => appEnv === "production" && get("STRIPE_SECRET_KEY") !== undefined,
    },
  },
  PLATFORM_FEE_PERCENT: { section: "payments", description: "Platform fee in percent (2 means 2%).", schema: percent, default: "0" },
  PLATFORM_FEE_FREE_TICKET_THRESHOLD: {
    section: "payments", description: "The first N completed tickets per event are free of the platform fee.", schema: integer, default: "0",
  },

  GIPHY_API_KEY: { section: "misc", description: "GIF search in the community feed.", schema: text },
  GIPHY_CACHE_TTL_MS: { section: "misc", description: "How long the health check caches the GIPHY result, in milliseconds.", schema: positive, default: "300000" },
  CACHE_TTL_MS: { section: "misc", description: "How long the health check caches other results, in milliseconds.", schema: positive, default: "30000" },
  HEALTH_DETAILS_TOKEN: { section: "misc", description: "Send this secret as x-health-token to see dependency details at /api/health.", schema: text },

  TELEGRAM_BOT_TOKEN: {
    section: "telegram", description: "Bot token from BotFather.", schema: text,
    requiredWhen: requiredWith("TELEGRAM_BOT_USERNAME", "TELEGRAM_WEBHOOK_SECRET"),
  },
  TELEGRAM_BOT_USERNAME: { section: "telegram", description: "Bot username.", schema: text, requiredWhen: requiredWith("TELEGRAM_BOT_TOKEN") },
  TELEGRAM_WEBHOOK_SECRET: {
    section: "telegram", schema: text, requiredWhen: requiredWith("TELEGRAM_BOT_TOKEN"),
    description: "Generate it with openssl rand -hex 32, then register the webhook with npm run telegram:webhook.",
  },
  TELEGRAM_LOGIN_CLIENT_ID: {
    section: "telegram", description: "Login credentials from BotFather.", schema: text, requiredWhen: requiredWith("TELEGRAM_LOGIN_CLIENT_SECRET"),
  },
  TELEGRAM_LOGIN_CLIENT_SECRET: {
    section: "telegram", description: "Login credentials from BotFather.", schema: text, requiredWhen: requiredWith("TELEGRAM_LOGIN_CLIENT_ID"),
  },

  VAPID_PUBLIC_KEY: {
    section: "push", description: "Replacing the keys invalidates existing subscriptions.", schema: text, requiredWhen: requiredWith("VAPID_PRIVATE_KEY"),
  },
  VAPID_PRIVATE_KEY: { section: "push", description: "Private push key.", schema: text, requiredWhen: requiredWith("VAPID_PUBLIC_KEY") },
  VAPID_SUBJECT: { section: "push", description: "Contact URL or mailto address. Defaults to BETTER_AUTH_URL.", schema: text },

  NEXT_PUBLIC_BRAND_NAME: {
    ...publicBuild, requiredIn: DEPLOYED, description: "Product name in the interface: Ventry or Venuva.", schema: text, example: "Ventry",
  },
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: {
    ...publicBuild, description: "Stripe browser key. Payments do not work without it.",
    schema: z.string().regex(/^pk_(test|live)_/, "must start with pk_test_ or pk_live_"),
  },
  NEXT_PUBLIC_GIT_COMMIT: { ...publicBuild, description: "Commit shown in the footer.", schema: text },
  NEXT_PUBLIC_GIT_TAG: { ...publicBuild, description: "Release tag shown in the footer.", schema: text },
  NEXT_PUBLIC_BUILD_DATE: { ...publicBuild, description: "Build date shown in the footer.", schema: text },

  TELEGRAM_POLLING: {
    ...tool, phases: ["runtime"], description: "Poll the development bot instead of using a webhook. Only for a bot without a webhook.", schema: flag, default: "false",
  },
  DEBUG_API_SECRET: {
    ...tool, phases: ["runtime"], commented: true,
    description: "For npm run debug:api. Put a separate secret of at least 32 characters in .env.development.local.",
  },
  DEV_SEED_PASSWORD: { ...tool, description: "Password for the local seed accounts." },
  DEV_USER_ADMIN_EMAIL: { ...tool, description: "Additional seed login. Each one needs an email and a password." },
  DEV_USER_ADMIN_PASSWORD: { ...tool, description: "Password for DEV_USER_ADMIN_EMAIL." },
  DEV_USER_PRIMARY_EMAIL: { ...tool, description: "Additional seed login." },
  DEV_USER_PRIMARY_PASSWORD: { ...tool, description: "Password for DEV_USER_PRIMARY_EMAIL." },
  DEV_USER_SECONDARY_EMAIL: { ...tool, description: "Additional seed login." },
  DEV_USER_SECONDARY_PASSWORD: { ...tool, description: "Password for DEV_USER_SECONDARY_EMAIL." },
  DB_DUMP_URL: { ...tool, description: "Source database for npm run db:sync." },
  DB_RESTORE_URL: { ...tool, description: "Target database for npm run db:sync, which overwrites it permanently." },
  DB_EXCLUDE_EXTENSIONS: { ...tool, description: "Extensions that npm run db:sync skips.", default: "prisma_postgres,pg_stat_statements" },
  PRISMA_EXPORT_DIR: { ...tool, commented: true, description: "Folder for database exports." },
} as const satisfies Record<string, Definition>;

export type Definitions = typeof definitions;
export type VariableName = keyof Definitions;
export const entries = Object.entries(definitions) as [VariableName, Definition][];
