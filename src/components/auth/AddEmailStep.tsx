"use client";

import { useState, type FormEvent } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { z } from "zod";
import authClient from "@/lib/auth/client";

const emailSchema = z.email();

/** Onboarding gate for Telegram sign-ups: replaces the placeholder email with a verified real one. */
export default function AddEmailStep({ returnTo }: { returnTo: string }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = emailSchema.safeParse(email.trim().toLowerCase());
    if (!parsed.success) return setError("Enter a valid email address.");
    setBusy(true);
    setError(null);
    try {
      // The link in this mail swaps in the address and brings the user back here to finish onboarding.
      const result = await authClient.changeEmail({ newEmail: parsed.data, callbackURL: returnTo });
      if (result.error) setError(result.error.message || "Could not send the confirmation email.");
      else setSentTo(parsed.data);
    } catch {
      setError("Connection interrupted. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <Stack spacing={2}>
        <Alert severity="success">
          We sent a confirmation link to <strong>{sentTo}</strong>. Open it to continue setting up your account.
        </Alert>
        <Typography variant="body2" color="text.secondary">
          No email after a few minutes? Check your spam folder. If this address already belongs to a Ventry account,
          sign in with that account instead and connect Telegram under Profile → Socials.
        </Typography>
        <Button onClick={() => setSentTo(null)}>Use a different email</Button>
      </Stack>
    );
  }

  return (
    <Box component="form" onSubmit={(event) => void submit(event)} noValidate>
      <Typography variant="h6" fontWeight={700} gutterBottom>Add your email</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Telegram doesn&apos;t share an email address. We need one for tickets, receipts and account recovery.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <TextField
        fullWidth
        required
        type="email"
        label="E-Mail"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        sx={{ mb: 2 }}
      />
      <Button type="submit" variant="contained" fullWidth disabled={busy || !email.trim()}>
        {busy ? "Sending…" : "Send confirmation link"}
      </Button>
    </Box>
  );
}
