// v1 (`ventry:ticket:v1:<event>:<ticket>`) had no secret, so ticket ids were guessable (#189). Only v2 is accepted.
const TICKET_QR_PREFIX = "ventry:ticket:v2";
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export type TicketQrPayload = {
  eventId: number;
  ticketId: number;
  token: string;
};

export function formatTicketQrPayload({ eventId, ticketId, token }: TicketQrPayload) {
  return `${TICKET_QR_PREFIX}:${eventId}:${ticketId}:${token}`;
}

export function parseTicketQrPayload(value: string): TicketQrPayload | null {
  const parts = value.trim().split(":");
  if (parts.length !== 6 || parts.slice(0, 3).join(":") !== TICKET_QR_PREFIX) return null;

  const eventId = Number(parts[3]);
  const ticketId = Number(parts[4]);
  const token = parts[5];
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(ticketId) || ticketId <= 0 || !TOKEN.test(token)) return null;
  return { eventId, ticketId, token };
}
