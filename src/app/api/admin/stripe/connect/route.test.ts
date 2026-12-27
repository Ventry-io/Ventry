// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import Stripe from "stripe";

const m = vi.hoisted(() => ({ auth: vi.fn(), findUser: vi.fn(), createSession: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ checkAdminAuth: m.auth, forbiddenResponse: vi.fn() }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { user: { findUnique: m.findUser } } }));
vi.mock("@/lib/stripe", () => ({ stripe: { accountSessions: { create: m.createSession } } }));
import { POST } from "./route";

const post = () => POST(new NextRequest("http://localhost/api/admin/stripe/connect", { method: "POST" }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.auth.mockResolvedValue({ authorized: true, user: { id: "user-1" } });
  m.findUser.mockResolvedValue({ id: "user-1", adminProfile: { stripeConnectId: "acct_1", organizationsOwned: [] } });
});

describe("POST /api/admin/stripe/connect errors", () => {
  it("passes Stripe's own message on to the organizer", async () => {
    m.createSession.mockRejectedValue(new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "No such account: acct_1" }));
    const response = await post();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "StripeInvalidRequestError: No such account: acct_1" });
  });

  it("keeps any other error in the server log", async () => {
    m.findUser.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    expect(await (await post()).json()).toEqual({ error: "Internal Server Error" });
  });
});
