"use client";

import { useEffect, useState } from "react";
import { Alert, FormControlLabel, FormGroup, Switch, Typography } from "@mui/material";

type Settings = { notifyEmail: boolean; notifyTelegram: boolean; notifyInApp: boolean; notifyPush: boolean; notifySessionReminders: boolean };

const OPTIONS: Array<{ key: keyof Settings; label: string; hint: string }> = [
  { key: "notifyEmail", label: "Email", hint: "Event updates and organizer messages by email" },
  { key: "notifyTelegram", label: "Telegram", hint: "Needs a connected Telegram account (Socials tab)" },
  { key: "notifyInApp", label: "In-app", hint: "Notifications in the bell menu" },
  { key: "notifyPush", label: "Push", hint: "Only on devices where you turned on push messages in the companion" },
  { key: "notifySessionReminders", label: "Session reminders", hint: "15 minutes before a session you saved, on devices with push messages" },
];

export default function NotificationSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/user/notification-settings")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Could not load notification settings."))))
      .then(setSettings)
      .catch((err: Error) => setError(err.message));
  }, []);

  const toggle = async (key: keyof Settings) => {
    if (!settings) return;
    const previous = settings;
    setSettings({ ...settings, [key]: !settings[key] }); // optimistic, reverted on failure
    setError(null);
    const res = await fetch("/api/user/notification-settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: !previous[key] }),
    }).catch(() => null);
    if (!res?.ok) {
      setSettings(previous);
      setError("Could not save the setting.");
    }
  };

  return (
    <>
      <Typography component="h2" variant="h5" fontWeight={700} sx={{ mb: 1 }}>Notifications</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Choose how events reach you. Account emails (sign-in, password, payments) are always sent. Important event notices
        still appear in-app when every channel is off. Mute single events under My registrations.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <FormGroup>
        {OPTIONS.map(({ key, label, hint }) => (
          <FormControlLabel
            key={key}
            disabled={!settings}
            control={<Switch checked={settings?.[key] ?? false} onChange={() => toggle(key)} />}
            label={
              <>
                <Typography>{label}</Typography>
                <Typography variant="caption" color="text.secondary">{hint}</Typography>
              </>
            }
            sx={{ mb: 1, alignItems: "flex-start", "& .MuiSwitch-root": { mt: -0.5 } }}
          />
        ))}
      </FormGroup>
    </>
  );
}
