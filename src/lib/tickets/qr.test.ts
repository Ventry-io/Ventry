import { describe, expect, it, vi } from "vitest";
import { formatTicketQrPayload, parseTicketQrPayload } from "./qr";

describe("ticket QR payloads", () => {
  it("formats and parses signed ticket payloads", () => {
    const payload = formatTicketQrPayload({ eventId: 12, ticketId: 345, token: "abcdefghijklmnopqrstuv" });

    expect(payload).toBe("ventry:ticket:v2:12:345:abcdefghijklmnopqrstuv");
    expect(parseTicketQrPayload(payload)).toEqual({ eventId: 12, ticketId: 345, token: "abcdefghijklmnopqrstuv" });
  });

  it("rejects unsigned v1 codes and plain ids (#189)", () => {
    expect(parseTicketQrPayload("ventry:ticket:v1:12:345")).toBeNull();
    expect(parseTicketQrPayload("345")).toBeNull();
  });

  it("rejects invalid payloads", () => {
    expect(parseTicketQrPayload("ventry:ticket:v2:abc:345:abcdefghijklmnopqrstuv")).toBeNull();
    expect(parseTicketQrPayload("ventry:ticket:v2:12:345:short")).toBeNull();
    expect(parseTicketQrPayload("not-a-ticket")).toBeNull();
  });

  it("verifies tokens only for the ticket they were issued for", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
    const { ticketQrToken, isValidTicketQrToken } = await import("./qr-token");
    const token = ticketQrToken(12, 345);
    expect(isValidTicketQrToken(12, 345, token)).toBe(true);
    expect(isValidTicketQrToken(12, 346, token)).toBe(false);
    expect(isValidTicketQrToken(13, 345, token)).toBe(false);
    vi.unstubAllEnvs();
  });
});
