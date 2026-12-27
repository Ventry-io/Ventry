"use client";

import { useEffect, useState } from "react";
import { Alert, Box, Button, Chip, IconButton, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { Delete, Telegram } from "@mui/icons-material";

type BotInfo = { username: string; chats: Partial<Record<"PRIVATE" | "GROUP" | "SUPERGROUP" | "CHANNEL", number>> } | null;
type Chat = { id: string; title: string | null; type: string; canPost: boolean; viaOwnBot: boolean; addedBy: string | null };
type Settings = { bot: BotInfo; groupBotUsername: string | null; chats: Chat[] };

const CHAT_LABELS = { PRIVATE: "people", GROUP: "groups", SUPERGROUP: "supergroups", CHANNEL: "channels" } as const;

export default function OrgTelegramBot({ orgId, isOwner }: { orgId: string; isOwner: boolean }) {
  const [settings, setSettings] = useState<Settings | undefined>(undefined);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/admin/organizations/${orgId}/telegram-bot`;

  useEffect(() => {
    fetch(url)
      .then(async response => (response.ok ? setSettings(await response.json()) : setError("Could not load the Telegram bot.")))
      .catch(() => setError("Could not load the Telegram bot."));
  }, [url]);

  const send = async (init: RequestInit, target = url) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(target, init);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Request failed.");
      if (target === url) setSettings(data);
      else setSettings(previous => previous && { ...previous, chats: previous.chats.filter(chat => `${url}/chats/${chat.id}` !== target) });
      setToken("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    void send({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: token.trim() }) });
  };

  if (settings === undefined) return error ? <Alert severity="error">{error}</Alert> : null;
  const { bot, groupBotUsername, chats } = settings;

  return (
    <Stack spacing={2} sx={{ maxWidth: 640 }}>
      <Box>
        <Typography variant="h6" fontWeight={700} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Telegram color="primary" /> Telegram bot
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Messages to your attendees on Telegram come from the official Ventry bot. Connect your own bot to send them under your name instead.
          Attendees then need to press Start in your bot once.
        </Typography>
      </Box>
      {error && <Alert severity="error">{error}</Alert>}

      {bot ? (
        <Stack spacing={1.5} alignItems="flex-start">
          <Typography>
            Connected: <a href={`https://t.me/${bot.username}`} target="_blank" rel="noopener noreferrer">@{bot.username}</a>
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {Object.entries(CHAT_LABELS).map(([type, label]) => (
              <Chip key={type} size="small" label={`${bot.chats[type as keyof typeof CHAT_LABELS] ?? 0} ${label}`} />
            ))}
          </Stack>
          {isOwner && <Button color="error" onClick={() => void send({ method: "DELETE" })} disabled={busy}>Disconnect bot</Button>}
        </Stack>
      ) : (
        <Typography variant="body2">No own bot connected. The official Ventry bot is used.</Typography>
      )}

      {isOwner ? (
        <Box component="form" onSubmit={save}>
          <Typography variant="subtitle2" gutterBottom>{bot ? "Replace bot" : "Connect your bot"}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Create a bot with @BotFather in Telegram and paste its token here. The token is stored encrypted.
          </Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <TextField
              label="Bot token"
              value={token}
              onChange={event => setToken(event.target.value)}
              type="password"
              autoComplete="off"
              size="small"
              fullWidth
              required
            />
            <Button type="submit" variant="contained" disabled={busy || !token.trim()}>{busy ? "Connecting…" : "Connect"}</Button>
          </Stack>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">Only the organization owner can change the bot.</Typography>
      )}

      {groupBotUsername && (
        <Box>
          <Typography variant="subtitle2" gutterBottom>Groups and channels</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Add @{groupBotUsername} to your con group, or to your channel as an administrator allowed to post messages. It appears here once
            Telegram confirms it.{!bot && " Connect your Telegram account in your profile first, so the group is assigned to you."}
          </Typography>
          {chats.length === 0 ? (
            <Typography variant="body2">No groups or channels yet.</Typography>
          ) : (
            <Stack spacing={1}>
              {chats.map(chat => (
                <Stack key={chat.id} direction="row" alignItems="center" justifyContent="space-between" sx={{ p: 1, border: 1, borderColor: "divider", borderRadius: 1 }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{chat.title || "Untitled chat"}</Typography>
                    <Typography variant="caption" color={chat.canPost ? "text.secondary" : "warning.main"}>
                      {chat.type.toLowerCase()} · {chat.viaOwnBot ? "own bot" : "official bot"}
                      {chat.addedBy && ` · added by ${chat.addedBy}`} · {chat.canPost ? "can post" : "missing permission to post"}
                    </Typography>
                  </Box>
                  <Tooltip title="Remove the bot from this chat">
                    <IconButton
                      aria-label={`Remove bot from ${chat.title || "chat"}`}
                      onClick={() => void send({ method: "DELETE" }, `${url}/chats/${chat.id}`)}
                      disabled={busy}
                    >
                      <Delete />
                    </IconButton>
                  </Tooltip>
                </Stack>
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Stack>
  );
}
