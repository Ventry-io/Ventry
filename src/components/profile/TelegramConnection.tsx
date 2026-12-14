"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, Chip, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { LinkOff, Telegram, Verified } from "@mui/icons-material";

type Status = {
  botUsername: string | null;
  account: { username: string | null; firstName: string | null; showOnProfile: boolean } | null;
  /** Connected, but only to a bot that no longer exists (official bot replaced). */
  needsReconnect?: boolean;
};

const POLL_MS = 3000;

export default function TelegramConnection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [waitingUntil, setWaitingUntil] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/user/telegram");
    if (!response.ok) throw new Error("Could not load Telegram status.");
    const next = (await response.json()) as Status;
    setStatus(next);
    return next;
  }, []);

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [load]);

  // After opening the bot, wait for the webhook to confirm the /start code.
  useEffect(() => {
    if (!waitingUntil) return;
    const timer = setInterval(() => {
      if (Date.now() > waitingUntil) return setWaitingUntil(null);
      load().then(next => { if (next.account && !next.needsReconnect) setWaitingUntil(null); }).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waitingUntil, load]);

  const run = async (action: () => Promise<Response>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      const response = await action();
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || fallback);
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    // Open the tab synchronously so popup blockers allow it, then point it at the deep link.
    const tab = window.open("", "_blank");
    const data = await run(() => fetch("/api/user/telegram", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), "Could not start Telegram connection.");
    if (!data?.url) return tab?.close();
    if (tab) tab.location.href = data.url;
    else window.location.href = data.url;
    setWaitingUntil(new Date(data.expiresAt).getTime());
  };

  const setShowOnProfile = async (showOnProfile: boolean) => {
    const data = await run(() => fetch("/api/user/telegram", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ showOnProfile }) }), "Could not save setting.");
    if (data) setStatus(previous => previous?.account ? { ...previous, account: { ...previous.account, showOnProfile } } : previous);
  };

  const disconnect = async () => {
    if (await run(() => fetch("/api/user/telegram", { method: "DELETE" }), "Could not disconnect Telegram.")) await load();
  };

  if (!status) return error ? <Alert severity="error">{error}</Alert> : null;
  if (!status.botUsername && !status.account) return null;
  const { account } = status;
  const handle = account?.username ? `@${account.username}` : account?.firstName ?? "Telegram account";

  return (
    <Box>
      <Typography variant="h5" fontWeight={700} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <Telegram color="primary" /> Telegram
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Connect your Telegram account through our bot to verify it and receive event updates from organizers as direct messages.
      </Typography>
      <Typography variant="caption" component="p" color="text.secondary" sx={{ mb: 2 }}>
        Optionally, if you don&apos;t want a Telegram integration and just want to share your socials, enter your username above.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {account ? (
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Chip icon={<Verified />} color="success" variant="outlined" label={`Connected as ${handle}`} />
            <Button size="small" color="error" startIcon={<LinkOff />} onClick={() => void disconnect()} disabled={busy}>Disconnect</Button>
          </Stack>
          {status.needsReconnect && (
            <Alert severity="warning" action={
              <Button color="inherit" size="small" onClick={() => void connect()} disabled={busy || Boolean(waitingUntil)}>
                {waitingUntil ? "Waiting…" : "Reconnect"}
              </Button>
            }>
              Our Telegram bot has changed. Reconnect to keep receiving event updates.
            </Alert>
          )}
          <FormControlLabel
            control={<Switch checked={account.showOnProfile} onChange={event => void setShowOnProfile(event.target.checked)} disabled={busy} />}
            label="Show as verified Telegram account on my public profile"
          />
        </Stack>
      ) : (
        <Stack spacing={1.5} alignItems="flex-start">
          <Button variant="contained" startIcon={<Telegram />} onClick={() => void connect()} disabled={busy || Boolean(waitingUntil)}>
            {waitingUntil ? "Waiting for Telegram…" : "Connect Telegram"}
          </Button>
          {waitingUntil && (
            <Typography variant="body2" color="text.secondary" role="status">
              Press <strong>Start</strong> in the Telegram chat that opened. This page updates automatically.
            </Typography>
          )}
        </Stack>
      )}
    </Box>
  );
}
