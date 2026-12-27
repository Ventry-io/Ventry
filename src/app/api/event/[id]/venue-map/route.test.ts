// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyVenueMap } from "@/types/schemas/event/venue-map";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), viewer: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { event: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/events/public-event", () => ({ getEventViewer: mocks.viewer, visibleEventWhere: (id: number) => ({ id, visible: true }) }));
vi.mock("@/lib/redis", () => ({ countRequests: mocks.count }));
import { GET } from "./route";

const get = (id = "7", headers: Record<string, string> = {}) => GET(new NextRequest(`https://local.dev:3443/api/event/${id}/venue-map`, { headers }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.viewer.mockResolvedValue({ admin: null, orgIds: [] });
  mocks.count.mockResolvedValue(1);
});

describe("GET /api/event/[id]/venue-map", () => {
  it("sends an unchanged map only once, and again after a change", async () => {
    mocks.findFirst.mockResolvedValue({ venueMap: emptyVenueMap(), schedule: [] });
    const etag = (await get()).headers.get("etag") as string;
    for (const tag of [etag, `W/${etag}`, `"old", ${etag}`]) {
      const response = await get("7", { "if-none-match": tag });
      expect(response.status).toBe(304);
      expect(await response.text()).toBe("");
    }
    mocks.findFirst.mockResolvedValue({ venueMap: emptyVenueMap(), schedule: [{ title: "New", startTime: "2027-05-01T10:00", endTime: "2027-05-01T11:00" }] });
    expect((await get("7", { "if-none-match": etag })).status).toBe(200);
  });
  it("limits requests by the address that the proxy saw", async () => {
    mocks.count.mockResolvedValue(1_201);
    const response = await get("7", { "x-forwarded-for": "1.1.1.1, 203.0.113.9" });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(mocks.count).toHaveBeenCalledWith("venue-map:203.0.113.9");
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });
  it("still answers when the request counter is down", async () => {
    mocks.count.mockRejectedValue(new Error("down"));
    mocks.findFirst.mockResolvedValue({ venueMap: emptyVenueMap(), schedule: [] });
    expect((await get()).status).toBe(200);
  });
  it("returns 404 for events the visitor cannot see, such as drafts", async () => {
    mocks.findFirst.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(mocks.findFirst).toHaveBeenCalledWith({ where: { id: 7, visible: true }, select: { venueMap: true, schedule: true } });
  });
  it("rejects an invalid id", async () => {
    expect((await get("abc")).status).toBe(400);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });
  it("returns the map and only what the map needs of the program", async () => {
    mocks.findFirst.mockResolvedValue({ venueMap: emptyVenueMap(), schedule: [
      { id: "late", title: "Late", startTime: "2027-05-01T12:00", endTime: "2027-05-01T13:00", locationId: "a", notes: "internal" },
      { title: "Early", startTime: "2027-05-01T10:00", endTime: "2027-05-01T11:00", location: "Somewhere" },
      { title: "Broken", startTime: "soon", endTime: "" },
    ] });
    const response = await get();
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(await response.json()).toEqual({ map: emptyVenueMap(), sessions: [
      { key: "1", title: "Early", time: expect.stringContaining("10:00"), locationId: null },
      { key: "late", title: "Late", time: expect.stringContaining("12:00"), locationId: "a" },
    ] });
  });
});
