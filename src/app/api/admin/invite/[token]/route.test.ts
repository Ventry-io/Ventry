import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma/prisma", () => ({ prisma: { adminInvitation: { findUnique: vi.fn(), update: vi.fn() } } }));
vi.mock("@/lib/auth/admin", () => ({ checkAdminAuth: vi.fn() }));

import { GET } from "./route";
import { prisma } from "@/lib/prisma/prisma";
import { checkAdminAuth } from "@/lib/auth/admin";

const invitation = {
  id: "inv-1", organizationId: "org-1", invitedEmail: "invitee@example.com", permissions: [], accessLevel: "WRITE",
  role: null, department: null, event: null, status: "PENDING", expiresAt: new Date(Date.now() - 1000),
  organization: { name: "Org", slug: "org" }, invitedByAdmin: { user: { name: "Owner" } },
};
const get = () => GET(new NextRequest("http://localhost/api/admin/invite/t"), { params: Promise.resolve({ token: "t" }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.adminInvitation.findUnique).mockResolvedValue(invitation as never);
});

it("hides the invitation from any organizer other than the invitee", async () => {
  vi.mocked(checkAdminAuth).mockResolvedValue({ authorized: true, user: { id: "u2", email: "attacker@example.com" } } as never);
  expect((await get()).status).toBe(404);
});

it("reports expiry without writing from a GET", async () => {
  vi.mocked(checkAdminAuth).mockResolvedValue({ authorized: true, user: { id: "u1", email: "Invitee@example.com" } } as never);
  expect((await get()).status).toBe(410);
  expect(prisma.adminInvitation.update).not.toHaveBeenCalled();
});
