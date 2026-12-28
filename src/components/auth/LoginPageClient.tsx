"use client";

import React from "react";
import Turnstile from "./Turnstile";
import LoginForm, { type LinkProvider } from "@/components/auth/LoginForm";
import { useSearchParams } from "next/navigation";
import Alert from "@mui/material/Alert";
import authClient from "@/lib/auth/client";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import { getCallbackPath } from "@/lib/auth/callback";
import CircularProgress from "@mui/material/CircularProgress";
import LastUsedIndicator from "./LastUsedIndicator";
import { BRAND_NAME } from "@/lib/brand";
import Telegram from "@mui/icons-material/Telegram";
import { NotYetRegistered } from "./template";

// All recognised status messages keyed by their URL param value.
// Priority is determined by the order they are checked below.
const STATUS_MESSAGES: Record<string, { severity: "success" | "info" | "warning" | "error"; title?: string; body: string }> = {
  // ?registered=true
  registered: {
    severity: "info",
    title: "Check your inbox",
    body: "If this e-mail address isn't registered yet, you'll receive a verification link shortly. Otherwise, try signing in or use 'Reset Password'.",
  },
  // ?status=email_verified
  email_verified: {
    severity: "success",
    title: "Email verified!",
    body: "Your e-mail address has been verified. You can now sign in.",
  },
  // ?status=password_reset
  password_reset: {
    severity: "success",
    title: "Password reset successful!",
    body: "Your password has been updated. You can now sign in with your new password.",
  },
  // ?status=logged_out
  logged_out: {
    severity: "info",
    body: "You have been signed out successfully.",
  },
  // ?status=session_expired
  session_expired: {
    severity: "warning",
    title: "Session expired",
    body: "Your session has expired. Please sign in again.",
  },
  // ?status=unauthorized
  unauthorized: {
    severity: "warning",
    title: "Authentication required",
    body: "You need to be signed in to access that page.",
  },
  // ?status=email_not_verified
  email_not_verified: {
    severity: "error",
    title: "Email not verified",
    body: "Please verify your e-mail address before signing in. Check your inbox for the verification link.",
  },
  // ?status=account_linked
  account_linked: {
    severity: "success",
    title: "Account linked!",
    body: "Your social account has been linked successfully. You can now sign in with it.",
  },
  // ?status=link_failed
  // ?status=telegram_login_failed (errorCallbackURL of the Telegram button)
  telegram_login_failed: {
    severity: "error",
    title: "Telegram sign-in failed",
    body: "Telegram sign-in was cancelled or could not be completed. Please try again.",
  },
  // ?status=auth_error (/api/auth/error, only an allowlisted code is passed along)
  auth_error: {
    severity: "error",
    title: "Authentication error",
    body: "Sign-in could not be completed. Please try again.",
  },
  link_failed: {
    severity: "error",
    title: "Account linking failed",
    body: "We could not link your account. Please try again or contact support.",
  },
};

export default function LoginPageClient({ telegramLogin = false, turnstileSiteKey = null }: { telegramLogin?: boolean; turnstileSiteKey?: string | null }) {
  const captchaRequired = turnstileSiteKey !== null;
  const [captchaToken, setCaptchaToken] = React.useState("");
  const [captchaAttempt, setCaptchaAttempt] = React.useState(0);
  const resetCaptcha = () => { setCaptchaToken(""); setCaptchaAttempt(value => value + 1); };
  const captchaHeaders = { "x-captcha-response": captchaToken };
  const searchParams = useSearchParams();
  const [mounted, setMounted] = React.useState(false);

  const callbackUrl = getCallbackPath(searchParams.get("callbackUrl"));
  const error = searchParams.get("error");
  const provider = searchParams.get("provider");
  const message = searchParams.get("message");
  const accountExists = searchParams.get("account_exists");

  // Resolve which single status banner to show (first match wins).
  // Read once from searchParams and store in state so it survives URL cleanup.
  const [resolvedStatus, setResolvedStatus] = React.useState<(typeof STATUS_MESSAGES)[string] | null>(null);

  const [linkingError, setLinkingError] = React.useState("");
  // Provider to link after password login; read before the URL params are stripped below.
  const [linkProvider, setLinkProvider] = React.useState<LinkProvider | undefined>();

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Preserve browser query status before cleaning history after hydration.
    setMounted(true);

    // Read from window.location.search — useSearchParams() can return empty
    // params during SSR/hydration when inside a Suspense boundary.
    const sp = new URLSearchParams(window.location.search);
    const cb = sp.get("callbackUrl") || "/";
    const msg = sp.get("message");

    // Resolve the status banner from URL params before stripping them.
    const exists = sp.get("account_exists") ? sp.get("provider") : null;
    if (exists === "google" || exists === "github") setLinkProvider(exists);

    if (sp.get("registered")) setResolvedStatus(STATUS_MESSAGES.registered);
    else {
      const status = sp.get("status");
      const errorCode = sp.get("error")?.match(/^[a-z_]{1,64}$/)?.[0];
      if ((status === "telegram_login_failed" || status === "auth_error") && errorCode) {
        // Better Auth appends its error code to errorCallbackURL; show it so failures are diagnosable.
        const base = STATUS_MESSAGES[status];
        setResolvedStatus({ ...base, body: `${base.body} (Error: ${errorCode})` });
      } else if (status && STATUS_MESSAGES[status]) setResolvedStatus(STATUS_MESSAGES[status]);
      else if (msg === "Password reset successful") setResolvedStatus(STATUS_MESSAGES.password_reset);
    }

    // Strip all status-related query params from the URL so they don't
    // persist across page refreshes or back-navigation.
    const paramsToStrip = ["registered", "status", "message", "error", "provider", "account_exists"];
    const hasStatusParam = paramsToStrip.some(k => sp.has(k));
    if (hasStatusParam) {
      const next = new URLSearchParams();
      if (cb && cb !== "/") next.set("callbackUrl", cb);
      const qs = next.toString();
      window.history.replaceState(null, "", `/login${qs ? `?${qs}` : ""}`);
    }
  }, []);

  const newUserCallbackURL = `/complete-profile?callbackUrl=${encodeURIComponent(callbackUrl)}`;

  const handleSocialSignIn = async (provider: "google" | "github" | "telegram") => {
    setLinkingError("");
    try {
      // Telegram failures land on the login page instead of Better Auth's bare /api/auth/error page.
      const errorCallbackURL = provider === "telegram" ? "/login?status=telegram_login_failed" : undefined;
      const result = await authClient.signIn.social({ provider, callbackURL: callbackUrl, newUserCallbackURL, errorCallbackURL }, { headers: captchaHeaders });
      if (result.error) setLinkingError(result.error.message || "Sign-in failed. Please retry.");
    } catch {
      setLinkingError("Connection interrupted. Please try again.");
    } finally { resetCaptcha(); }
  };

  if (!mounted) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", p: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <>
      {turnstileSiteKey !== null && <Turnstile key={captchaAttempt} siteKey={turnstileSiteKey} onChange={setCaptchaToken} />}
      {linkingError && <Alert severity="error">{linkingError}</Alert>}
      {/* Single mutually-exclusive status banner */}
      {resolvedStatus && (
        <Box sx={{ mb: 2 }}>
          <Alert severity={resolvedStatus.severity}>
            {resolvedStatus.title && (
              <Typography variant="body2" fontWeight="bold" gutterBottom>
                {resolvedStatus.title}
              </Typography>
            )}
            <Typography variant="body2">{resolvedStatus.body}</Typography>
          </Alert>
        </Box>
      )}

      {resolvedStatus === STATUS_MESSAGES.registered && (
        <Button href={`/check-email?callbackUrl=${encodeURIComponent(callbackUrl)}`} sx={{ mb: 2 }}>Open email confirmation</Button>
      )}

      {(linkProvider || (accountExists && provider)) && (
        <Box sx={{ mb: 2 }}>
          <Alert severity="info">
            <Typography variant="body2" fontWeight="bold" gutterBottom>
              Account Already Exists
            </Typography>
            {linkProvider ? (
              <Typography variant="body2">
                This email already has a {BRAND_NAME} account. Sign in with your password or passkey below, and we will
                link your {linkProvider === "github" ? "GitHub" : "Google"} account right after.
              </Typography>
            ) : (
              <Typography variant="body2">
                This email already has a {BRAND_NAME} account. Sign in below, then link this login under Profile → Linked Accounts.
              </Typography>
            )}
          </Alert>
        </Box>
      )}

      {error === "PleaseLoginFirst" && provider && (
        <Box sx={{ mb: 2 }}>
          <Alert severity="warning">
            <Typography variant="body2" fontWeight="bold" gutterBottom>
              Account Linking Required
            </Typography>
            <Typography variant="body2">
              We found an existing account with this email. Please log in with your existing account
              first, then you can link your {provider === "github" ? "GitHub" : "Google"} account
              from your profile.
            </Typography>
          </Alert>
        </Box>
      )}

      {error === "AccessDenied" && message === "AccountExists" && (
        <Box sx={{ mb: 2 }}>
          <Alert severity="info">
            <Typography variant="body2" fontWeight="bold" gutterBottom>
              Account Already Exists
            </Typography>
            <Typography variant="body2">
              An account with this email already exists. Please log in to link this provider to your
              account.
            </Typography>
          </Alert>
        </Box>
      )}

      <Stack spacing={3}>
        <LoginForm callbackUrl={callbackUrl} captchaRequired={captchaRequired} captchaToken={captchaToken} resetCaptcha={resetCaptcha} linkProvider={linkProvider} />
        <Divider sx={{ color: "text.secondary", typography: "body2" }}>or continue with</Divider>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          {telegramLogin && (
            <LoginMethodBox>
              <Button variant="outlined" fullWidth startIcon={<Telegram />} disabled={captchaRequired && !captchaToken} onClick={() => void handleSocialSignIn("telegram")}>
                Telegram
              </Button>
              <LastUsedIndicator loginMethod="telegram" />
            </LoginMethodBox>
          )}
          <LoginMethodBox>
            <Button variant="outlined" fullWidth disabled={captchaRequired && !captchaToken} onClick={() => void handleSocialSignIn("google")}>
              Google
            </Button>
            <LastUsedIndicator loginMethod="google" />
          </LoginMethodBox>
          <LoginMethodBox>
            <Button variant="outlined" fullWidth disabled={captchaRequired && !captchaToken} onClick={() => void handleSocialSignIn("github")}>
              GitHub
            </Button>
            <LastUsedIndicator loginMethod="github" />
          </LoginMethodBox>
        </Stack>
        <Typography variant="caption" color="text.secondary" align="center">
          A Passkey lets you sign in without a password. If you don&apos;t have one yet, create it.
        </Typography>
        <NotYetRegistered />
      </Stack>
  </>
  );
}

function LoginMethodBox({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{ flex: 1, display: "flex", flexDirection: "column", gap: 1 }}>
      {children}
    </Box>
  );
}
