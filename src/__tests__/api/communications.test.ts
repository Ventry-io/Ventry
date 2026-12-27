import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/generated/prisma", () => ({ Prisma: { PrismaClientKnownRequestError: class extends Error {} } }));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: {
    registration: { count: vi.fn() },
    communicationCampaign: { create: vi.fn(), updateMany: vi.fn() },
  },
}));
vi.mock("@/lib/auth/event-admin", () => ({ checkEventAdminAuth: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({
  forbiddenResponse: vi.fn((error?: string) => Response.json({ error: error ?? "Forbidden" }, { status: 403 })),
}));

import * as campaignsRoute from "@/app/api/admin/event/[id]/communications/campaigns/route";
import * as cancelRoute from "@/app/api/admin/event/[id]/communications/campaigns/[campaignId]/route";
import { checkEventAdminAuth } from "@/lib/auth/event-admin";
import { prisma } from "@/lib/prisma/prisma";

const mockedAuth = checkEventAdminAuth as unknown as ReturnType<typeof vi.fn>;
const m = prisma as unknown as {
  registration: Record<string, ReturnType<typeof vi.fn>>;
  communicationCampaign: Record<string, ReturnType<typeof vi.fn>>;
};

const payload = {
  category: "TRANSACTIONAL",
  channels: ["EMAIL"],
  subject: "Room change",
  body: "Hi {{name}}",
  filter: { pendingPayment: true },
  confirmedAudienceSize: 3,
  confirm: true,
};
const post = (body: unknown) =>
  campaignsRoute.POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "4" }) });

beforeEach(() => {
  vi.clearAllMocks();
  mockedAuth.mockResolvedValue({ authorized: true, adminId: "a1", user: { id: "u1", email: "o@x" }, canWrite: true });
  m.registration.count.mockResolvedValue(3);
  m.communicationCampaign.create.mockImplementation(async ({ data }) => ({ id: "c1", ...data }));
});

describe("POST /communications/campaigns", () => {
  it("requires the COMMUNICATIONS permission with write access", async () => {
    mockedAuth.mockResolvedValue({ authorized: false, error: "Insufficient organization permissions" });
    expect((await post(payload)).status).toBe(403);
    expect(mockedAuth).toHaveBeenCalledWith(4, expect.anything(), "COMMUNICATIONS", true);
    expect(m.communicationCampaign.create).not.toHaveBeenCalled();
  });

  it("queues the campaign scoped to the authorized event with an audit trail", async () => {
    const res = await post(payload);
    expect(res.status).toBe(201);
    expect(m.registration.count.mock.calls[0][0].where).toMatchObject({ eventId: 4 });
    expect(m.communicationCampaign.create.mock.calls[0][0].data).toMatchObject({
      eventId: 4, createdByAdminId: "a1", createdByUserId: "u1", confirmedAudienceSize: 3, filter: expect.objectContaining({ pendingPayment: true }),
    });
  });

  it("requires explicit confirmation", async () => {
    expect((await post({ ...payload, confirm: false })).status).toBe(422);
  });

  it("rejects malformed templates", async () => {
    expect((await post({ ...payload, body: "Hi {{email}}" })).status).toBe(422);
    expect((await post({ ...payload, subject: "Hi {{name}" })).status).toBe(422);
  });

  it("rejects a stale audience count", async () => {
    m.registration.count.mockResolvedValue(5);
    const res = await post(payload);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ count: 5 });
  });
});

describe("DELETE /communications/campaigns/[campaignId]", () => {
  const del = () =>
    cancelRoute.DELETE(new NextRequest("http://localhost/x", { method: "DELETE" }), { params: Promise.resolve({ id: "4", campaignId: "c1" }) });

  it("only cancels scheduled campaigns of the same event", async () => {
    m.communicationCampaign.updateMany.mockResolvedValue({ count: 1 });
    expect((await del()).status).toBe(200);
    expect(m.communicationCampaign.updateMany.mock.calls[0][0].where).toEqual({ id: "c1", eventId: 4, status: "SCHEDULED" });
  });

  it("refuses once dispatch started", async () => {
    m.communicationCampaign.updateMany.mockResolvedValue({ count: 0 });
    expect((await del()).status).toBe(409);
  });
});
