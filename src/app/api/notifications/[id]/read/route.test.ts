import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const prismaMock = vi.hoisted(() => ({
  notification: {
    updateMany: vi.fn(),
  },
}));

vi.mock("@/lib/prisma/prisma", () => ({ prisma: prismaMock }));

const getSessionMock = vi.fn();
vi.mock("@/lib/auth/session", () => ({ getSession: () => getSessionMock() }));

import { PATCH } from "./route";

const USER_ID = "user-1";
const NOTIF_ID = "notif-abc";
const PARAMS = { params: Promise.resolve({ id: NOTIF_ID }) };

function req(body?: unknown) {
  return new NextRequest(`http://localhost/api/notifications/${NOTIF_ID}/read`, {
    method: "PATCH",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("PATCH /api/notifications/[id]/read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ user: { id: USER_ID } });
    prismaMock.notification.updateMany.mockResolvedValue({ count: 1 });
  });

  it("returns 401 without session", async () => {
    getSessionMock.mockResolvedValue(null);
    const res = await PATCH(req(), PARAMS);
    expect(res.status).toBe(401);
  });

  it("returns 404 when notification does not belong to user", async () => {
    prismaMock.notification.updateMany.mockResolvedValue({ count: 0 });
    const res = await PATCH(req(), PARAMS);
    expect(res.status).toBe(404);
  });

  it("marks notification as read by default, scoped to current user", async () => {
    const res = await PATCH(req(), PARAMS);
    expect(res.status).toBe(200);

    const body = await res.json() as { notification: { id: string; read: boolean } };
    expect(body.notification).toEqual({ id: NOTIF_ID, read: true });
    expect(prismaMock.notification.updateMany).toHaveBeenCalledWith({
      where: { id: NOTIF_ID, userId: USER_ID },
      data: { read: true },
    });
  });

  it("marks notification as unread with { read: false }", async () => {
    const res = await PATCH(req({ read: false }), PARAMS);
    expect(res.status).toBe(200);
    expect(prismaMock.notification.updateMany).toHaveBeenCalledWith({
      where: { id: NOTIF_ID, userId: USER_ID },
      data: { read: false },
    });
  });
});
