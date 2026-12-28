import { Alert, Box, Chip, Stack, Typography } from "@mui/material";
import QRCode from "react-qr-code";
import type { CompanionBundle } from "@/lib/companion/contract";

const STATUS: Record<CompanionBundle["registration"]["status"], string> = {
  PENDING: "Not confirmed yet", CONFIRMED: "Confirmed", APPROVED: "Approved", WAITLISTED: "On the waiting list", CANCELLED: "Cancelled",
};
export const admission = ({ registration, ticket }: CompanionBundle) =>
  registration.checkedInAt ? "Checked in" : ticket.qr ? "Ready for check-in" : STATUS[registration.status];

export default function Ticket({ bundle, stale }: { bundle: CompanionBundle; stale: boolean }) {
  const { event, registration, ticket } = bundle;
  return <Stack spacing={2} alignItems="center" sx={{ textAlign: "center" }}>
    <Typography component="h1" variant="h4">My ticket</Typography>
    <Typography>{event.name}</Typography>
    {/* Always dark on white, because scanners fail on inverted codes. */}
    {ticket.qr && <Box sx={{ bgcolor: "#fff", p: 2, borderRadius: 2, width: "100%", maxWidth: 340 }}>
      <QRCode value={ticket.qr} title={`QR code of ticket ${ticket.number}`} bgColor="#ffffff" fgColor="#000000" style={{ width: "100%", height: "auto", display: "block" }} />
    </Box>}
    <Typography component="p" variant="h5">Ticket {ticket.number}</Typography>
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="center">
      <Chip label={admission(bundle)} color={ticket.qr ? "success" : "warning"} />
      {registration.tier && <Chip label={registration.tier} variant="outlined" />}
    </Stack>
    {registration.checkedInAt && <Typography>Checked in on {new Date(registration.checkedInAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</Typography>}
    {ticket.problem && <Alert severity="warning" sx={{ textAlign: "start" }}>There is no QR code yet: {ticket.problem}.</Alert>}
    {stale && <Alert severity="info" sx={{ textAlign: "start" }}>This is the ticket as last loaded. The check-in decides whether it is still valid.</Alert>}
    <Typography color="text.secondary">Show this code only at the check-in. Whoever has it can use your ticket.</Typography>
  </Stack>;
}
