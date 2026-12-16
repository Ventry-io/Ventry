import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const prismaMock = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  account: {
    update: vi.fn(),
    create: vi.fn(),
  },
}));

vi.mock("@/lib/prisma/prisma", () => ({
  default: prismaMock,
  prisma: prismaMock,
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: vi.fn(),
}));

import * as userRoute from "@/app/api/user/route";
import { getSession } from "@/lib/auth/session";

const mockedGetSession = getSession as unknown as ReturnType<typeof vi.fn>;

function patchRequest(body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) {
  return new NextRequest("http://localhost/api/user", {
    method: "PATCH",
    headers,
    body: JSON.stringify(body),
  });
}

function deleteRequest(url: string) {
  return new NextRequest(url, { method: "DELETE" });
}

function getRequest(url: string) {
  return new NextRequest(url, { method: "GET" });
}

describe("App Router: /api/user PATCH", () => {
  it("never changes the password (must go through better-auth change-password)", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    prismaMock.user.findUnique.mockResolvedValue({ id: "user-1" });
    prismaMock.user.update.mockResolvedValue({ id: "user-1" });
    await userRoute.PATCH(patchRequest({ id: "user-1", password: "password" }));
    expect(prismaMock.account.update).not.toHaveBeenCalled();
    expect(prismaMock.account.create).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ password: expect.anything() }) }));
  });

  it.each([true, false])("persists convention visibility %s", async (showConventions) => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    prismaMock.user.findUnique.mockResolvedValue({ id: "user-1", accounts: [] });
    prismaMock.user.update.mockResolvedValue({ id: "user-1", showConventions });
    const response = await userRoute.PATCH(patchRequest({ id: "user-1", showConventions }));
    expect(response.status).toBe(200);
    expect(prismaMock.user.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { showConventions }, select: expect.objectContaining({ showConventions: true }),
    }));
    await expect(response.json()).resolves.toMatchObject({ showConventions });
  });

  it("rejects non-boolean convention visibility", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    const response = await userRoute.PATCH(patchRequest({ id: "user-1", showConventions: "true" }));
    expect(response.status).toBe(400);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires authentication", async () => {
    mockedGetSession.mockResolvedValue(null);

    const response = await userRoute.PATCH(patchRequest({ id: "user-1", name: "User" }));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
  });

  it("requires JSON content", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({ id: "user-1", name: "User" }, { "content-type": "text/plain" }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid content type" });
  });

  it("prevents users from updating another profile", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(patchRequest({ id: "user-2", name: "Other User" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "Forbidden - You can only update your own profile",
    });
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("allows clearing optional country fields", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    prismaMock.user.findUnique.mockResolvedValue({
      id: "user-1",
      accounts: [],
    });
    prismaMock.user.update.mockImplementation(({ data }) => ({
      id: "user-1",
      ...data,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    }));

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        name: "Valid Name",
        country: null,
        addressCountry: null,
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      id: "user-1",
      country: null,
      addressCountry: null,
    });
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "user-1" },
        data: expect.objectContaining({
          country: null,
          addressCountry: null,
        }),
      }),
    );
  });

  it("rejects email updates that bypass verification", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    const response = await userRoute.PATCH(patchRequest({ id: "user-1", email: "new@example.com" }));
    expect(response.status).toBe(400);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("normalizes country fields to ISO country codes", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    prismaMock.user.findUnique.mockResolvedValue({
      id: "user-1",
      accounts: [],
    });
    prismaMock.user.update.mockImplementation(({ data }) => ({
      id: "user-1",
      ...data,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    }));

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        name: "Valid Name",
        country: "us",
        addressCountry: "Germany",
      }),
    );

    expect(response.status).toBe(200);
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          country: "US",
          addressCountry: "DE",
        }),
      }),
    );
  });

  it("rejects unchecked country values before updating the user", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        country: "Narnia",
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties.country.errors).toContain("Select a valid country");
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("rejects overlong country values before updating the user", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        addressCountry: "X".repeat(200),
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties.addressCountry.errors).toContain("Country is too long");
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("rejects future birth dates before updating the user", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
    const nextYear = new Date();
    nextYear.setFullYear(nextYear.getFullYear() + 1);

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        dateOfBirth: nextYear.toISOString(),
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties.dateOfBirth.errors).toContain("Birth date must be realistic");
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("rejects unrealistically old birth dates before updating the user", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        dateOfBirth: "1000-01-01T00:00:00.000Z",
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties.dateOfBirth.errors).toContain("Birth date must be realistic");
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("returns validation errors for invalid profile fields", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        country: 123,
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties.country.errors).toContain("Invalid input: expected string, received number");
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ["name", "a", "Too small: expected string to have >=2 characters"],
    ["legalName", "X".repeat(201), "Too big: expected string to have <=200 characters"],
    ["addressLine1", "X".repeat(201), "Too big: expected string to have <=200 characters"],
    ["addressLine2", "X".repeat(201), "Too big: expected string to have <=200 characters"],
    ["addressCity", "X".repeat(121), "Too big: expected string to have <=120 characters"],
    ["addressState", "X".repeat(121), "Too big: expected string to have <=120 characters"],
    ["addressPostalCode", "X".repeat(41), "Too big: expected string to have <=40 characters"],
    ["bio", "X".repeat(501), "Too big: expected string to have <=500 characters"],
    ["pronouns", "X".repeat(51), "Too big: expected string to have <=50 characters"],
  ])("rejects an overlong %s before updating the user", async (field, value, expectedError) => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        [field]: value,
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties[field].errors).toContain(expectedError);
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("rejects overlong nested socialLinks values before updating the user", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.PATCH(
      patchRequest({
        id: "user-1",
        socialLinks: { telegram: "X".repeat(101) },
      }),
    );

    expect(response.status).toBe(400);
    const payload = await response.json();
    expect(payload.error.properties.socialLinks.properties.telegram.errors).toContain(
      "Too big: expected string to have <=100 characters",
    );
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
});

describe("App Router: /api/user GET", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });
  });

  it("requires authentication and never lists users", async () => {
    mockedGetSession.mockResolvedValue(null);
    for (const url of ["http://localhost/api/user", "http://localhost/api/user?userId=user-1", "http://localhost/api/user?page=1&limit=100"]) {
      const response = await userRoute.GET(getRequest(url));
      expect(response.status).toBe(401);
    }
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.user.findMany).not.toHaveBeenCalled();
  });

  it("refuses to return another user's private data", async () => {
    const response = await userRoute.GET(getRequest("http://localhost/api/user?userId=user-2"));

    expect(response.status).toBe(403);
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("returns the signed-in user's own profile", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: "user-1", name: "Valid Name" });

    const response = await userRoute.GET(getRequest("http://localhost/api/user"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ id: "user-1" });
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "user-1" } }));
  });

  it("returns 404 when the signed-in user no longer exists", async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);

    const response = await userRoute.GET(getRequest("http://localhost/api/user"));

    expect(response.status).toBe(404);
  });
});

describe("App Router: /api/user DELETE", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires authentication", async () => {
    mockedGetSession.mockResolvedValue(null);

    const response = await userRoute.DELETE(
      deleteRequest("http://localhost/api/user?userId=user-1"),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
  });

  it("requires a userId query parameter", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.DELETE(deleteRequest("http://localhost/api/user"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "User ID is required" });
  });

  it("prevents users from deleting another user's account", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } });

    const response = await userRoute.DELETE(
      deleteRequest("http://localhost/api/user?userId=user-2"),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "Forbidden - You can only delete your own account",
    });
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it("refuses to delete with a session older than 15 minutes", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" }, session: { createdAt: new Date(Date.now() - 16 * 60_000) } });

    const response = await userRoute.DELETE(
      deleteRequest("http://localhost/api/user?userId=user-1"),
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/Sign in again/);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it("deletes the user's own account", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" }, session: { createdAt: new Date(Date.now() - 14 * 60_000) } });
    prismaMock.user.findUnique.mockResolvedValue({ id: "user-1" });

    const response = await userRoute.DELETE(
      deleteRequest("http://localhost/api/user?userId=user-1"),
    );

    expect(response.status).toBe(200);
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "user-1" } });
  });
});

