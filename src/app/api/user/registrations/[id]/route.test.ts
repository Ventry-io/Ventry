// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: m.session }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { registration: { updateMany: m.updateMany } } }));
import { PATCH } from "./route";

const patch = (body: unknown) =>
  PATCH(new NextRequest("https://local.dev/api/user/registrations/r1", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "r1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ user: { id: "u1" } });
  m.updateMany.mockResolvedValue({ count: 1 });
});

describe("PATCH /api/user/registrations/[id]", () => {
  it("mutes only the signed-in user's own registration", async () => {
    expect((await patch({ notificationsMuted: true })).status).toBe(200);
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "r1", userId: "u1" }, data: { notificationsMuted: true } });
  });

  it("404s for someone else's registration and rejects other fields", async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    expect((await patch({ notificationsMuted: true })).status).toBe(404);
    expect((await patch({ status: "CONFIRMED" })).status).toBe(400);
  });

  it("requires a session", async () => {
    m.session.mockResolvedValue(null);
    expect((await patch({ notificationsMuted: true })).status).toBe(401);
  });
});
