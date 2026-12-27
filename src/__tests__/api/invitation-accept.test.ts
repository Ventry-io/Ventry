import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AdminInvitationStatus } from "@/generated/prisma";

const p = vi.hoisted(() => ({
  adminInvitation: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn() },
  adminOrganizationMembership: { findUnique: vi.fn(), create: vi.fn() },
  crewAssignment: { upsert: vi.fn() },
  $transaction: vi.fn(),
}));
const session = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma/prisma", () => ({ prisma: p }));
vi.mock("@/app/api/auth/auth", () => ({ auth: { api: { getSession: session } } }));
vi.mock("next/headers", () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }));

import { POST } from "@/app/api/admin/organizations/[id]/invitations/[token]/accept/route";

const params = { params: Promise.resolve({ id: "org", token: "tok" }) };
const request = () =>
  new NextRequest("https://local.dev:3443/api/admin/organizations/org/invitations/tok/accept", {
    method: "POST",
  });

const baseInvitation = {
  id: "inv-1",
  organizationId: "org",
  invitedEmail: "member@example.com",
  permissions: [],
  accessLevel: "WRITE" as const,
  eventId: null as number | null,
  departmentId: null as string | null,
  role: null as string | null,
  status: AdminInvitationStatus.PENDING,
  expiresAt: new Date(Date.now() + 86400000),
};

beforeEach(() => {
  vi.clearAllMocks();
  session.mockResolvedValue({ user: { id: "user-1" } });
  p.user.findUnique.mockResolvedValue({
    email: "member@example.com",
    isAdmin: true,
    adminProfile: { id: "admin-1" },
  });
  p.adminInvitation.findUnique.mockResolvedValue(baseInvitation);
  p.adminInvitation.updateMany.mockResolvedValue({ count: 1 });
  p.adminOrganizationMembership.findUnique.mockResolvedValue(null);
  p.adminOrganizationMembership.create.mockResolvedValue({ id: "membership-1" });
  p.$transaction.mockImplementation(async (fn: (tx: typeof p) => unknown) => fn(p));
});

describe("invitation accept", () => {
  it("creates a membership without a crew assignment for a plain org invite", async () => {
    const res = await POST(request(), params);
    expect(res.status).toBe(200);
    expect(p.adminOrganizationMembership.create).toHaveBeenCalled();
    expect(p.crewAssignment.upsert).not.toHaveBeenCalled();
  });

  it("creates the crew assignment for the invited event on accept", async () => {
    p.adminInvitation.findUnique.mockResolvedValue({
      ...baseInvitation,
      eventId: 5,
      departmentId: "dept-1",
      role: "Stage manager",
    });
    const res = await POST(request(), params);
    expect(res.status).toBe(200);
    expect(p.crewAssignment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId_membershipId: { eventId: 5, membershipId: "membership-1" } },
        create: { eventId: 5, membershipId: "membership-1", departmentId: "dept-1", role: "Stage manager" },
        update: { departmentId: "dept-1", role: "Stage manager" },
      }),
    );
  });

  it("reuses an existing membership's id for the crew assignment", async () => {
    p.adminOrganizationMembership.findUnique.mockResolvedValue({ id: "existing-membership" });
    p.adminInvitation.findUnique.mockResolvedValue({ ...baseInvitation, eventId: 5 });
    await POST(request(), params);
    expect(p.adminOrganizationMembership.create).not.toHaveBeenCalled();
    expect(p.crewAssignment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId_membershipId: { eventId: 5, membershipId: "existing-membership" } },
      }),
    );
  });
});
