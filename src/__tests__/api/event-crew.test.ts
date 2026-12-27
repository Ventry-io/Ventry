import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const p = vi.hoisted(() => ({
  event: { findUnique: vi.fn() },
  adminOrganizationMembership: { findMany: vi.fn(), findFirst: vi.fn() },
  crewDepartment: { findMany: vi.fn(), findFirst: vi.fn() },
  crewAssignment: { deleteMany: vi.fn(), upsert: vi.fn() },
  registration: { findMany: vi.fn() },
}));
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma/prisma", () => ({ prisma: p }));
vi.mock("@/lib/auth/event-admin", () => ({ checkEventAdminAuth: auth }));

import { GET, PATCH } from "@/app/api/admin/event/[id]/crew/route";

const params = { params: Promise.resolve({ id: "1" }) };
const request = (body?: unknown) =>
  new NextRequest(
    "https://local.dev:3443/api/admin/event/1/crew",
    body ? { method: "PATCH", body: JSON.stringify(body) } : {},
  );

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ authorized: true, canWrite: true });
  p.event.findUnique.mockResolvedValue({ organizationId: "org" });
  p.adminOrganizationMembership.findMany.mockResolvedValue([]);
  p.crewDepartment.findMany.mockResolvedValue([]);
  p.adminOrganizationMembership.findFirst.mockResolvedValue({ id: "membership-1", organizationId: "org" });
  p.registration.findMany.mockResolvedValue([]);
});

describe("event crew roster", () => {
  it("rejects when the admin has no access to the event", async () => {
    auth.mockResolvedValue({ authorized: false, error: "No access to this event" });
    expect((await GET(request(), params)).status).toBe(403);
  });

  it("404s for a personal event with no organization", async () => {
    p.event.findUnique.mockResolvedValue({ organizationId: null });
    expect((await GET(request(), params)).status).toBe(404);
  });

  it("lists org members with their assignment and registration status for this event only", async () => {
    p.adminOrganizationMembership.findMany.mockResolvedValue([
      {
        id: "membership-1",
        adminId: "admin-1",
        accessLevel: "WRITE",
        admin: { user: { id: "u1", name: "Alex", email: "alex@example.com", image: null } },
        crewAssignments: [{ departmentId: "dept-1", role: "Stage manager", department: { name: "Stage" } }],
      },
      {
        id: "membership-2",
        adminId: "admin-2",
        accessLevel: "READ",
        admin: { user: { id: "u2", name: "Sam", email: "sam@example.com", image: null } },
        crewAssignments: [],
      },
    ]);
    p.registration.findMany.mockResolvedValue([{ userId: "u1" }]);
    const res = await GET(request(), params);
    const body = await res.json();
    expect(body.members[0].assignment).toEqual({
      departmentId: "dept-1",
      role: "Stage manager",
      department: { name: "Stage" },
    });
    expect(body.members[0].registered).toBe(true);
    expect(body.members[1].registered).toBe(false);
    expect(body.canWrite).toBe(true);
  });

  it("blocks assignment without write access", async () => {
    auth.mockResolvedValue({ authorized: false, error: "Read-only organization access" });
    const res = await PATCH(
      request({ action: "assign", membershipId: "membership-1", departmentId: null, role: null }),
      params,
    );
    expect(res.status).toBe(403);
  });

  it("rejects a membership from another organization", async () => {
    p.adminOrganizationMembership.findFirst.mockResolvedValue(null);
    const res = await PATCH(
      request({ action: "assign", membershipId: "outsider", departmentId: null, role: null }),
      params,
    );
    expect(res.status).toBe(404);
  });

  it("rejects a department scoped to a different event", async () => {
    p.crewDepartment.findFirst.mockResolvedValue({ id: "dept-1", eventId: 2 });
    const res = await PATCH(
      request({ action: "assign", membershipId: "membership-1", departmentId: "dept-1", role: null }),
      params,
    );
    expect(res.status).toBe(400);
    expect(p.crewAssignment.upsert).not.toHaveBeenCalled();
  });

  it("assigns an org-wide department and role for this event", async () => {
    p.crewDepartment.findFirst.mockResolvedValue({ id: "dept-1", eventId: null });
    const res = await PATCH(
      request({ action: "assign", membershipId: "membership-1", departmentId: "dept-1", role: "Stage manager" }),
      params,
    );
    expect(res.status).toBe(200);
    expect(p.crewAssignment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId_membershipId: { eventId: 1, membershipId: "membership-1" } },
        create: { eventId: 1, membershipId: "membership-1", departmentId: "dept-1", role: "Stage manager" },
        update: { departmentId: "dept-1", role: "Stage manager" },
      }),
    );
  });

  it("unassigns a member from this event's crew", async () => {
    const res = await PATCH(request({ action: "unassign", membershipId: "membership-1" }), params);
    expect(res.status).toBe(200);
    expect(p.crewAssignment.deleteMany).toHaveBeenCalledWith({
      where: { eventId: 1, membershipId: "membership-1" },
    });
  });
});
