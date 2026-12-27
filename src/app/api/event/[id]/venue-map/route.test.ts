// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyVenueMap } from "@/types/schemas/event/venue-map";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), viewer: vi.fn() }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { event: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/events/public-event", () => ({ getEventViewer: mocks.viewer, visibleEventWhere: (id: number) => ({ id, visible: true }) }));
import { GET } from "./route";

const get = (id = "7") => GET(new NextRequest(`https://local.dev:3443/api/event/${id}/venue-map`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.viewer.mockResolvedValue({ admin: null, orgIds: [] });
});

describe("GET /api/event/[id]/venue-map", () => {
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
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ map: emptyVenueMap(), sessions: [
      { key: "1", title: "Early", time: expect.stringContaining("10:00"), locationId: null },
      { key: "late", title: "Late", time: expect.stringContaining("12:00"), locationId: "a" },
    ] });
  });
});
