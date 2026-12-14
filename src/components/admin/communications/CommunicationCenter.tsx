"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";

type Product = { id: string; name: string; type: string };
type Template = { id: string; name: string; subject: string; body: string };
type Stats = Record<"PENDING" | "SENDING" | "SENT" | "FAILED" | "SKIPPED" | "UNCONFIRMED", number>;
type Campaign = {
  id: string;
  subject: string;
  category: "TRANSACTIONAL" | "MARKETING";
  channels: string[];
  status: "SCHEDULED" | "SENDING" | "SENT" | "CANCELLED";
  scheduledAt: string;
  createdAt: string;
  createdBy: string;
  confirmedAudienceSize: number;
  stats: Stats;
  /** Estimated ms left per channel while scheduled or sending, else null. */
  remaining: Partial<Record<Channel, number>> | null;
};
type Channel = "EMAIL" | "IN_APP" | "TELEGRAM";
type Preview = {
  count: number;
  sample: Array<{ name: string; ticketId: number }>;
  errors: string[];
  rendered: { subject: string; body: string };
  estimates: Record<Channel, number>;
};

const CHANNEL_LABEL: Record<Channel, string> = { EMAIL: "Email", IN_APP: "In-app", TELEGRAM: "Telegram" };
const HISTORY_REFRESH_MS = 30_000;

function formatDuration(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 1) return "done";
  if (minutes < 60) return `~${minutes} min`;
  return `~${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const durations = (channels: Channel[], ms: Partial<Record<Channel, number>>) =>
  channels.map((channel) => `${CHANNEL_LABEL[channel]} ${formatDuration(ms[channel] ?? 0)}`).join(" · ");

const STATUSES = ["CONFIRMED", "APPROVED", "PENDING", "WAITLISTED", "CANCELLED"] as const;
const STATUS_COLOR = { SCHEDULED: "info", SENDING: "warning", SENT: "success", CANCELLED: "default" } as const;

export default function CommunicationCenter({
  eventId,
  eventName,
  products,
  canWrite,
}: {
  eventId: number;
  eventName: string;
  products: Product[];
  canWrite: boolean;
}) {
  const base = `/api/admin/event/${eventId}/communications`;
  const [category, setCategory] = useState<"TRANSACTIONAL" | "MARKETING">("TRANSACTIONAL");
  const [channels, setChannels] = useState<string[]>(["EMAIL"]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [statuses, setStatuses] = useState<string[]>(["CONFIRMED", "APPROVED"]);
  const [productIds, setProductIds] = useState<string[]>([]);
  const [pendingPayment, setPendingPayment] = useState(false);
  const [hasAccommodation, setHasAccommodation] = useState(false);
  const [withoutRoomAssignment, setWithoutRoomAssignment] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [previewState, setPreviewState] = useState<{ key: string; value: Preview } | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ severity: "success" | "error"; text: string } | null>(null);

  const filter = { statuses, productIds, pendingPayment, hasAccommodation, withoutRoomAssignment };
  // A preview only counts for the audience and content it was computed for.
  const previewKey = JSON.stringify([category, subject, body, filter]);
  const preview = previewState?.key === previewKey ? previewState.value : null;

  const call = useCallback(async (url: string, method: string, payload?: unknown) => {
    const res = await fetch(url, {
      method,
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = Array.isArray(data.error) ? data.error.map((i: { message: string }) => i.message).join(", ") : data.error;
      throw new Error(error || "Request failed");
    }
    return data;
  }, []);

  const loadHistory = useCallback(
    () => Promise.all([call(`${base}/campaigns`, "GET"), call(`${base}/templates`, "GET")]).then(([history, tpl]) => {
      setCampaigns(history.campaigns);
      setTemplates(tpl.templates);
    }),
    [base, call],
  );

  useEffect(() => {
    loadHistory().catch((e: Error) => setMessage({ severity: "error", text: e.message }));
  }, [loadHistory]);

  // Keep progress and remaining time current while something is queued or sending.
  const active = campaigns.some((c) => c.status === "SCHEDULED" || c.status === "SENDING");
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => loadHistory().catch(() => {}), HISTORY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, loadHistory]);

  const run = async (action: () => Promise<string | undefined>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ severity: "success", text });
    } catch (e) {
      setMessage({ severity: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const refreshPreview = () =>
    run(async () => {
      setPreviewState({ key: previewKey, value: await call(`${base}/preview`, "POST", { category, filter, subject, body }) });
      return undefined;
    });

  const send = () =>
    run(async () => {
      if (!preview) return undefined;
      await call(`${base}/campaigns`, "POST", {
        category,
        channels,
        subject,
        body,
        filter,
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
        confirmedAudienceSize: preview.count,
        confirm: true,
      });
      setConfirmOpen(false);
      setPreviewState(null);
      await loadHistory();
      return scheduledAt ? "Message scheduled." : "Message queued for delivery.";
    });

  const toggle = (list: string[], value: string, set: (next: string[]) => void) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" component="h1">Communications</Typography>
        <Typography color="text.secondary">{eventName}</Typography>
      </Box>

      {message && <Alert severity={message.severity} onClose={() => setMessage(null)}>{message.text}</Alert>}

      {canWrite && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="h6" component="h2" gutterBottom>Compose</Typography>
          <Stack spacing={2}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                select
                label="Type"
                value={category}
                onChange={(e) => setCategory(e.target.value as typeof category)}
                helperText={category === "MARKETING" ? "Optional message: skips attendees who unsubscribed and adds an unsubscribe link." : "Operational notice about the registration. Sent regardless of marketing opt-out."}
                sx={{ minWidth: 220 }}
              >
                <MenuItem value="TRANSACTIONAL">Operational notice</MenuItem>
                <MenuItem value="MARKETING">Optional / marketing</MenuItem>
              </TextField>
              <FormGroup row>
                <FormControlLabel control={<Checkbox checked={channels.includes("EMAIL")} onChange={() => toggle(channels, "EMAIL", setChannels)} />} label="Email" />
                <FormControlLabel control={<Checkbox checked={channels.includes("IN_APP")} onChange={() => toggle(channels, "IN_APP", setChannels)} />} label="In-app notification" />
                <FormControlLabel control={<Checkbox checked={channels.includes("TELEGRAM")} onChange={() => toggle(channels, "TELEGRAM", setChannels)} />} label="Telegram" />
              </FormGroup>
              {templates.length > 0 && (
                <TextField
                  select
                  label="Template"
                  value=""
                  onChange={(e) => {
                    const t = templates.find((x) => x.id === e.target.value);
                    if (t) { setSubject(t.subject); setBody(t.body); }
                  }}
                  sx={{ minWidth: 200 }}
                >
                  {templates.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
                </TextField>
              )}
            </Stack>
            <TextField label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} inputProps={{ maxLength: 200 }} />
            <TextField
              label="Message"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              multiline
              minRows={6}
              helperText="Placeholders: {{name}}, {{eventName}}, {{ticketId}}. Blank lines start new paragraphs."
            />
            <Box>
              <Button
                size="small"
                disabled={busy || !subject.trim() || !body.trim()}
                onClick={() => {
                  const name = window.prompt("Template name");
                  if (name) run(async () => { await call(`${base}/templates`, "POST", { name, subject, body }); await loadHistory(); return "Template saved."; });
                }}
              >
                Save as template
              </Button>
            </Box>

            <Typography variant="subtitle1" component="h3">Audience</Typography>
            <FormGroup row>
              {STATUSES.map((s) => (
                <FormControlLabel key={s} control={<Checkbox checked={statuses.includes(s)} onChange={() => toggle(statuses, s, setStatuses)} />} label={s.toLowerCase()} />
              ))}
            </FormGroup>
            <TextField
              select
              label="Booked product (any of)"
              value={productIds}
              onChange={(e) => setProductIds(typeof e.target.value === "string" ? e.target.value.split(",") : (e.target.value as string[]))}
              SelectProps={{ multiple: true }}
            >
              {products.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.type.toLowerCase()})</MenuItem>)}
            </TextField>
            <FormGroup row>
              <FormControlLabel control={<Checkbox checked={pendingPayment} onChange={(e) => setPendingPayment(e.target.checked)} />} label="Payment pending" />
              <FormControlLabel control={<Checkbox checked={hasAccommodation} onChange={(e) => setHasAccommodation(e.target.checked)} />} label="Booked a hotel room" />
              <FormControlLabel control={<Checkbox checked={withoutRoomAssignment} onChange={(e) => setWithoutRoomAssignment(e.target.checked)} />} label="No room assigned yet" />
            </FormGroup>

            <TextField
              type="datetime-local"
              label="Schedule (optional)"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              InputLabelProps={{ shrink: true }}
              helperText="Leave empty to send right away. Scheduled messages can be cancelled until dispatch starts."
              sx={{ maxWidth: 320 }}
            />

            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" disabled={busy || statuses.length === 0} onClick={refreshPreview}>Preview audience</Button>
              <Button
                variant="outlined"
                disabled={busy || !channels.includes("EMAIL") || !subject.trim() || !body.trim()}
                onClick={() => run(async () => { const r = await call(`${base}/test`, "POST", { category, subject, body }); return `Test email sent to ${r.to}.`; })}
              >
                Send test to me
              </Button>
              <Button
                variant="contained"
                disabled={busy || !preview || preview.count === 0 || preview.errors.length > 0 || channels.length === 0 || !subject.trim() || !body.trim()}
                onClick={() => setConfirmOpen(true)}
              >
                {scheduledAt ? "Schedule…" : "Send…"}
              </Button>
            </Stack>

            {preview && (
              <Paper variant="outlined" sx={{ p: 2, bgcolor: "action.hover" }}>
                <Typography fontWeight={600}>{preview.count} recipient{preview.count === 1 ? "" : "s"}</Typography>
                {channels.length > 0 && preview.count > 0 && (
                  <Typography variant="body2" color="text.secondary">
                    Estimated delivery time once sending starts: {durations(channels as Channel[], preview.estimates)}
                  </Typography>
                )}
                {preview.sample.length > 0 && (
                  <Typography variant="body2" color="text.secondary">
                    e.g. {preview.sample.map((r) => `${r.name} (#${r.ticketId})`).join(", ")}
                  </Typography>
                )}
                {preview.errors.map((e) => <Alert key={e} severity="error" sx={{ mt: 1 }}>{e}</Alert>)}
                <Typography variant="subtitle2" sx={{ mt: 2 }}>{preview.rendered.subject}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{preview.rendered.body}</Typography>
              </Paper>
            )}
          </Stack>
        </Paper>
      )}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h6" component="h2" gutterBottom>History</Typography>
        {campaigns.length === 0 ? (
          <Typography color="text.secondary">No messages sent yet.</Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Subject</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Sent by</TableCell>
                  <TableCell>Scheduled</TableCell>
                  <TableCell align="right">Audience</TableCell>
                  <TableCell align="right">Sent / skipped / failed / unconfirmed</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {campaigns.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>{c.subject}</TableCell>
                    <TableCell>{c.category === "MARKETING" ? "Optional" : "Operational"} · {c.channels.join(", ").toLowerCase()}</TableCell>
                    <TableCell>
                      <Chip size="small" label={c.status.toLowerCase()} color={STATUS_COLOR[c.status]} />
                      {c.remaining && (
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                          {c.status === "SCHEDULED" ? "Takes " : "Left: "}
                          {durations(c.channels as Channel[], c.remaining)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{c.createdBy}</TableCell>
                    <TableCell>{new Date(c.scheduledAt).toLocaleString()}</TableCell>
                    <TableCell align="right">{c.confirmedAudienceSize}</TableCell>
                    <TableCell align="right">{c.stats.SENT} / {c.stats.SKIPPED} / {c.stats.FAILED} / {c.stats.UNCONFIRMED}</TableCell>
                    <TableCell>
                      {canWrite && c.status === "SCHEDULED" && (
                        <Button
                          size="small"
                          color="error"
                          disabled={busy}
                          onClick={() => run(async () => { await call(`${base}/campaigns/${c.id}`, "DELETE"); await loadHistory(); return "Message cancelled."; })}
                        >
                          Cancel
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>Confirm {scheduledAt ? "scheduled message" : "send"}</DialogTitle>
        <DialogContent>
          <Typography>
            &ldquo;{subject}&rdquo; goes to <strong>{preview?.count ?? 0}</strong> attendee{preview?.count === 1 ? "" : "s"} via {channels.join(" and ").toLowerCase()}
            {scheduledAt ? ` on ${new Date(scheduledAt).toLocaleString()}` : " now"}. This cannot be undone once dispatch starts.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>Back</Button>
          <Button variant="contained" disabled={busy} onClick={send}>Confirm and {scheduledAt ? "schedule" : "send"}</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
