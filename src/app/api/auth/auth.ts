import { betterAuth } from "better-auth";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/prisma/prisma";
import { toNextJsHandler } from "better-auth/next-js";
import { createAuthMiddleware, APIError, getSessionFromCtx } from "better-auth/api";
import { passkey } from "@better-auth/passkey";
import { lastLoginMethod, twoFactor, multiSession } from "better-auth/plugins";
import { hashPassword } from "@/lib/bcrypt";
import { verifyPassword } from "@/lib/auth/verify";
import { sendMail } from "@/lib/mail";
import { escapeHtml, renderComponentToHTML } from "@/lib/helpers/html";
import EmailVerificationMail from "@/components/emails/EmailVerificationMail";
import { getTrustedOrigins } from "@/lib/security/origins";
import { TELEGRAM_PROVIDER_ID, onTelegramAccountCreated, provesPlaceholderReplacement, telegramLoginPlugins } from "@/lib/auth/telegram-login";
import { isPlaceholderEmail } from "@/lib/user/placeholder-email";
import { getOAuthProxyConfig, isBlockedOAuthProxyPath, oauthProxyPlugins } from "@/lib/auth/oauth-proxy";
import { DISPLAY_NAME_MAX_LENGTH } from "@/lib/user/display-name";
import { signUpAdditionalFieldsSchema, updateUserFieldsSchema } from "@/types/schemas/signup";
import { resolveUniqueUsername, sanitizeUsername, isUsernameAvailable } from "@/lib/user/unique-name";

const cookiePrefix = "VENTRY";
const BCRYPT_MAX_BYTES = 72;
const oauthProxyConfig = getOAuthProxyConfig();

function clampDisplayName(name: string | null | undefined) {
    return name?.slice(0, DISPLAY_NAME_MAX_LENGTH);
}

export const auth = betterAuth({
    rateLimit: {
        enabled: true,
        window: 15 * 60,
        max: 100,
        // Mail-sending endpoints: an unverified (Telegram) account can point change-email at any address,
        // and the reset/verification mails go to arbitrary existing addresses. Keep them from becoming a mail cannon.
        customRules: {
            "/sign-up/email": { window: 60, max: 3 },
            "/send-verification-email": { window: 60, max: 1 },
            "/change-email": { window: 60 * 60, max: 3 },
            "/request-password-reset": { window: 15 * 60, max: 3 },
            "/two-factor/send-otp": { window: 5 * 60, max: 3 },
        },
    },
    advanced: {
        cookiePrefix,
    },
    baseURL: process.env.BETTER_AUTH_URL || process.env.NEXTAUTH_URL || "https://local.dev:3443",
    trustedOrigins: getTrustedOrigins(),
    secret: process.env.BETTER_AUTH_SECRET,
    plugins: [
        passkey(),
        lastLoginMethod(),
        multiSession(),
        // REMOVED nextCookies() - causes state_mismatch with custom domains
        twoFactor({
            otpOptions: {
                async sendOTP({ user, otp }) {
                    const { success } = await sendMail(user.email, "Your Ventry sign-in code", `<p>Your sign-in code: <strong>${escapeHtml(otp)}</strong></p><p>It expires in a few minutes. If you did not try to sign in, change your password.</p>`);
                    if (!success) throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not send the sign-in code." });
                },
            }
        }),
        // Staging callback host and approved PR previews only; see docs/pr-previews.md.
        ...oauthProxyPlugins(oauthProxyConfig),
        ...telegramLoginPlugins(),
    ],
    session: {},
    hooks: {
        before: createAuthMiddleware(async (ctx) => {
            if (isBlockedOAuthProxyPath(oauthProxyConfig, ctx.path)) {
                throw new APIError("NOT_FOUND");
            }
            if (["/sign-in/email", "/sign-up/email", "/sign-in/social", "/passkey/verify-authentication"].includes(ctx.path)) {
                if (!await verifyTurnstile(ctx.headers)) {
                    throw new APIError("FORBIDDEN", { message: "Security check failed or expired. Please retry." });
                }
            }
            // bcrypt ignores bytes past 72, and maxPasswordLength counts characters.
            const newPassword = ctx.path === "/sign-up/email" ? ctx.body?.password : ctx.body?.newPassword;
            if (typeof newPassword === "string" && Buffer.byteLength(newPassword) > BCRYPT_MAX_BYTES) {
                throw new APIError("BAD_REQUEST", { message: "Password too long" });
            }
            // user.image is only set from the OAuth profile; a client value would feed the avatar import (SSRF, #183).
            if (ctx.path === "/update-user" && ctx.body && "image" in ctx.body) {
                throw new APIError("BAD_REQUEST", { message: "Upload profile pictures from your profile page." });
            }
            if (ctx.path === "/update-user") {
                const profile = updateUserFieldsSchema.safeParse(ctx.body ?? {});
                if (!profile.success) {
                    throw new APIError("BAD_REQUEST", { message: profile.error.issues[0]?.message ?? "Invalid profile data" });
                }
            }
            // Telegram login only via redirect: a client-submitted ID token could be replayed without our nonce.
            if ((ctx.path === "/sign-in/social" || ctx.path === "/link-social") && ctx.body?.provider === TELEGRAM_PROVIDER_ID && ctx.body?.idToken) {
                throw new APIError("BAD_REQUEST", { message: "Use the Telegram sign-in button." });
            }
            if (ctx.path === "/unlink-account") {
                const session = await getSessionFromCtx(ctx);
                if (!session) return; // The endpoint's session middleware rejects unauthenticated requests.
                const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
                const target = accounts.find(account => account.id === ctx.body?.accountId);
                if (target?.providerId === "credential" || target?.providerId === "credentials") {
                    throw new APIError("BAD_REQUEST", { message: "Email sign-in is required and cannot be removed." });
                }
                if (!accounts.some(account => account.providerId === "credential" && account.password)) {
                    throw new APIError("BAD_REQUEST", { message: "Set an email password before removing linked accounts." });
                }
                return;
            }
            // Registration writes go straight through better-auth, bypassing any
            // client-side zod schema entirely, so this is the real validation
            // boundary for legalName/address*/name on sign-up.
            if (ctx.path !== "/sign-up/email") {
                return;
            }

            const parsed = signUpAdditionalFieldsSchema.safeParse(ctx.body);
            if (!parsed.success) {
                throw new APIError("BAD_REQUEST", {
                    message: parsed.error.issues[0]?.message ?? "Invalid registration data",
                });
            }

            if (!(await isUsernameAvailable(sanitizeUsername(parsed.data.name)))) {
                throw new APIError("CONFLICT", { message: "This username is taken. Choose another." });
            }

            return {
                context: {
                    ...ctx,
                    body: {
                        ...ctx.body,
                        ...parsed.data,
                    },
                },
            };
        }),
    },
    databaseHooks: {
        account: {
            create: {
                after: async (account) => {
                    if (account.providerId === TELEGRAM_PROVIDER_ID) await onTelegramAccountCreated(account);
                },
            },
        },
        user: {
            update: {
                // Telegram sign-ups replace their placeholder via change-email; the clicked link proves the new
                // address, but Better Auth keeps emailVerified=false. Scoped tightly, see provesPlaceholderReplacement.
                before: async (data, ctx) => {
                    if (ctx?.path === "/verify-email" && data.emailVerified === false && provesPlaceholderReplacement(data, ctx.query?.token)) {
                        return { data: { ...data, emailVerified: true } };
                    }
                },
            },
            create: {
                // Fires for every new user (email/password AND OAuth) right
                // before the DB insert - the one place a username can be set
                // that isn't subject to `input: false` field-stripping (see
                // the `username` additionalField comment above), so this is
                // the single choke point for auto-generating one.
                before: async (user, ctx) => {
                    // Social sign-up with an address the provider has not verified: refusing it stops a pre-account
                    // hijack (attacker claims victim@x via an unverified GitHub email, victim later resets the password
                    // and uses an account the attacker can still enter). Email sign-up verifies by link instead.
                    if (!user.emailVerified && ctx?.path !== "/sign-up/email" && !isPlaceholderEmail(user.email)) {
                        throw new APIError("FORBIDDEN", { message: "Verify this email address with your provider first, or sign up with email." });
                    }
                    const seed = (typeof user.name === "string" && user.name.trim()) || "user";
                    const username = await resolveUniqueUsername(sanitizeUsername(seed));
                    return { data: { username } };
                },
            },
        },
    },
    user: {
        changeEmail: {
            enabled: true,
            sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
                const html = await renderComponentToHTML(EmailVerificationMail, {
                    userName: user.name,
                    newEmail,
                    verificationUrl: url,
                    expiryHours: 24,
                });
                const { success } = await sendMail(user.email, "Confirm Your Email Change - Ventry", html);
                if (!success) throw new Error("Failed to send email change confirmation");
            },
        },
        additionalFields: {
            isAdmin: {
                type: "boolean",
                required: false,
                defaultValue: false,
                input: false, // not settable by users
            },
            legalName: {
                type: "string",
                required: false,
            },
            // Unique, changeable handle backing /profile/[username]. Set for
            // every new user by databaseHooks.user.create.before below
            // (covers both OAuth and email/password signups at the single
            // pre-insert choke point), and later only via the dedicated
            // username-change endpoint (changeUsername()). `input: false`
            // blocks it from a generic better-auth update-user call, so the
            // 90-day reservation can't be bypassed.
            username: {
                type: "string",
                required: false,
                input: false,
            },
            // Raw "First Last" name from the OAuth profile, captured once at
            // signup as a suggestion for the legalName step in
            // CompleteProfileWizard. Deliberately separate from `legalName`
            // itself: event registration requires the user to confirm their
            // check-in name rather than silently treating a provider's
            // display name as their legal identity.
            // NOT input:false - better-auth's OAuth-profile merge
            // (parseAdditionalUserInputFromProviderProfile) silently drops
            // any additionalField marked input:false before it ever reaches
            // the DB, which would make mapProfileToUser's value below a
            // no-op. Harmless to leave settable-by-client: a user can already
            // freely type any legalName they want via the wizard, so there's
            // nothing to protect here.
            oauthLegalNameSuggestion: {
                type: "string",
                required: false,
            },
            addressLine1: {
                type: "string",
                required: false,
                returned: false,
            },
            addressLine2: {
                type: "string",
                required: false,
                returned: false,
            },
            addressCity: {
                type: "string",
                required: false,
                returned: false,
            },
            addressState: {
                type: "string",
                required: false,
                returned: false,
            },
            addressPostalCode: {
                type: "string",
                required: false,
                returned: false,
            },
            addressCountry: {
                type: "string",
                required: false,
                returned: false,
            }
        }
    },
    account: {
        accountLinking: {
            // Implicit linking only when the provider says the email is verified. No trustedProviders:
            // trust skips that check. Signed-in users link via authClient.linkSocial.
            enabled: true
        }
    },
    emailVerification: {
        sendOnSignUp: true, // TODO: Set to true
        sendOnSignIn: false,
        expiresIn: 24 * 60 * 60, // 24 hours (correct property name)

        autoSignInAfterVerification: true,

        sendVerificationEmail: async ({ user, url }) => {
            // Telegram sign-ups start without a mailbox; they verify the real one via change-email in onboarding.
            if (isPlaceholderEmail(user.email)) return;
            const verificationUrl = new URL(url);
            const callbackURL = verificationUrl.searchParams.get("callbackURL");
            if (!callbackURL || callbackURL === "/") {
                verificationUrl.searchParams.set("callbackURL", "/?status=email_verified");
            }
            // Send email verification using proper template
            try {
                // The address is unverified, so it may belong to a stranger: never put the attacker-chosen
                // display name into this mail (spam/phishing text from our domain).
                const verificationHTML = await renderComponentToHTML(EmailVerificationMail, {
                    userName: "there",
                    verificationUrl: verificationUrl.toString(),
                    expiryHours: 24
                });

                const { success, error } = await sendMail(
                    user.email,
                    "Verify Your Email Address - Ventry",
                    verificationHTML
                );
                
                if (!success) {
                    console.error("Failed to send verification email:", error);
                    throw new Error(`Failed to send verification email: ${error}`);
                }
            } catch (err) {
                console.error("Error sending verification email:", err);
                throw err; // Rethrow to let better-auth handle retries if needed
            }
        }
    },
    database: prismaAdapter(prisma, {
        provider: "postgresql",
        transaction: true
    }),
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        password: {
            hash: hashPassword,
            verify: verifyPassword
        },
        // bcrypt silently ignores bytes after 72; the before hook also rejects multibyte passwords over that.
        maxPasswordLength: BCRYPT_MAX_BYTES,
        revokeSessionsOnPasswordReset: true,
        // Duplicate sign-ups get a generic success (no enumeration, #191); tell the real owner instead.
        async onExistingUserSignUp({ user }) {
            await sendMail(user.email, "Sign-up attempt on your Ventry account", `<p>Hi ${escapeHtml(user.name || 'there')},</p><p>Someone tried to create a Ventry account with this email address. You already have one: sign in, or reset your password if you forgot it.</p><p>If this was not you, you can ignore this email.</p>`);
        },
        async sendResetPassword({ user, url}) {
            // Send password reset email
            try {
                const { success, error } = await sendMail(
                    user.email,
                    "Reset Your Password",
                    `<p>Hi ${escapeHtml(user.name || 'there')},</p><p>You requested to reset your password. Click the link below to continue:</p><p><a href="${escapeHtml(url)}">Reset Password</a></p><p>If you didn't request this, you can safely ignore this email.</p>`
                );
                
                if (!success) {
                    console.error("Failed to send password reset email:", error);
                }
            } catch (err) {
                console.error("Error sending password reset email:", err);
            }
        },
    },
    socialProviders: {
        google: {
            enabled: true,
            prompt: "select_account", // Always choose a google account on login
            clientId: process.env.GOOGLE_CLIENT_ID || "",
            clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
            mapProfileToUser(profile) {
                const clamped = clampDisplayName(profile.name);
                return {
                    name: clamped,
                    oauthLegalNameSuggestion: clamped,
                    email: profile.email,
                    image: profile.picture,
                    emailVerified: profile.email_verified
                }
            },
            disableSignUp: false // Allow new users to sign up via Google
        },
        github: {
            enabled: true,
            clientId: process.env.GITHUB_CLIENT_ID || "",
            clientSecret: process.env.GITHUB_CLIENT_SECRET || "",
            mapProfileToUser(profile) {
                const clamped = clampDisplayName(profile.name || profile.login);
                return {
                    name: clamped,
                    // profile.login is a handle, not a legal name - only suggest
                    // one when GitHub actually gave us a "First Last" name.
                    oauthLegalNameSuggestion: clampDisplayName(profile.name),
                    email: profile.email,
                    image: profile.avatar_url,
                    // No emailVerified override: better-auth reads the real flag from /user/emails.
                    // Forcing true let an unverified GitHub email take over a Ventry account.
                }
            },
            disableSignUp: false // Allow new users to sign up via GitHub
        }
    }
});

export const { POST, GET } = toNextJsHandler(auth);
