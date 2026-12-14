// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { findFirst, create } = vi.hoisted(() => ({ findFirst: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/prisma/prisma", () => ({ default: { user: { findFirst, create } } }));
vi.mock("@/lib/auth/turnstile", () => ({ verifyTurnstile: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/bcrypt", () => ({ hashPassword: vi.fn().mockResolvedValue("hashed") }));
import { POST } from "./route";

beforeEach(() => vi.clearAllMocks());

describe("POST /api/admin/auth/register", () => {
  it("stores a hashed password on a credential account Better Auth can find", async () => {
    findFirst.mockResolvedValue(null);
    const body = { email: "admin@example.com", password: "Sup3rSecret!", name: "Admin" };
    const response = await POST(new NextRequest("https://local.dev/api/admin/auth/register", { method: "POST", body: JSON.stringify(body) }));
    expect(response.status).toBe(201);
    const { data } = create.mock.calls[0][0];
    expect(data.accounts.create).toEqual({ providerId: "credential", accountId: data.id, password: "hashed" });
    expect(JSON.stringify(create.mock.calls)).not.toContain("Sup3rSecret!");
  });
});
