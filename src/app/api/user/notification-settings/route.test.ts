// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), findUnique: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: m.session }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { user: { findUnique: m.findUnique, update: m.update } } }));
import { GET, PATCH } from "./route";

const req = (method: string, body?: unknown) =>
  new NextRequest("https://local.dev/api/user/notification-settings", { method, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ user: { id: "u1" } });
});

describe("/api/user/notification-settings", () => {
  it("requires a session", async () => {
    m.session.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await PATCH(req("PATCH", { notifyEmail: false }))).status).toBe(401);
  });

  it("reads and updates only the signed-in user's channels", async () => {
    m.findUnique.mockResolvedValue({ notifyEmail: true, notifyTelegram: true, notifyInApp: true });
    expect(await (await GET(req("GET"))).json()).toEqual({ notifyEmail: true, notifyTelegram: true, notifyInApp: true });
    m.update.mockResolvedValue({ notifyEmail: false, notifyTelegram: true, notifyInApp: true });
    expect((await PATCH(req("PATCH", { notifyEmail: false }))).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "u1" }, data: { notifyEmail: false } }));
  });

  it("rejects unknown fields and non-boolean values", async () => {
    expect((await PATCH(req("PATCH", { isAdmin: true }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { notifyEmail: "no" }))).status).toBe(400);
    expect(m.update).not.toHaveBeenCalled();
  });
});
