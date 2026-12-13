// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getSession, findUnique } = vi.hoisted(() => ({ getSession: vi.fn(), findUnique: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { user: { findUnique } } }));
import { middleware } from "./profileCompletion";

const complete = { legalName: "Fox Mulder", addressLine1: "Main St 1", addressCity: "Berlin", addressPostalCode: "10115", addressCountry: "DE" };
const request = () => new NextRequest("https://local.dev/events/e1/register", { headers: { cookie: "VENTRY.session_token=t" } });

beforeEach(() => findUnique.mockResolvedValue(complete));

describe("profileCompletion middleware", () => {
  it("lets complete profiles book", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", email: "fox@example.com" } });
    expect((await middleware(request())).headers.get("location")).toBeNull();
  });

  it("sends Telegram sign-ups without a real email to onboarding first", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", email: "tg-1@telegram.invalid" } });
    expect((await middleware(request())).headers.get("location")).toContain("/complete-profile?intent=billing");
  });
});
