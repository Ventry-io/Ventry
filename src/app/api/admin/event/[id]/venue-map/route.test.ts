// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ access: vi.fn(), find: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ forbiddenResponse: () => Response.json({ error: "Forbidden" }, { status: 403 }) }));
vi.mock("@/lib/auth/event-admin", () => ({ checkEventAdminAuth: mocks.access }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { event: { findUnique: mocks.find, updateMany: mocks.update } } }));

import { mapRevision } from "@/lib/events/map-revision";
import { PUT } from "./route";

const gate = { id: "gate", name: "Gate", description: "", lat: 48.78, lng: 9.18 };
const plan = { url: "https://cdn.example.com/plan.jpg", lat: 48.78, lng: 9.18, widthMeters: 120, aspect: 0.7, rotation: 15 };
const ground = { id: "ground", name: "Ground floor", url: "https://cdn.example.com/ground.jpg", widthMeters: 80, aspect: 0.6 };
const stage = { id: "stage", name: "Main stage", description: "", floorId: "ground", x: 0.5, y: 0.2 };
const corridor = { id: "corridor", floorId: "ground", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] };
const stairs = { id: "stairs", kind: "stairs", name: "Stairs", stops: [{ floorId: "ground", x: 0.9, y: 0.5 }] };
const room = { id: "hall", floorId: "ground", name: "", locationId: "stage", doors: [{ x: 0.5, y: 0.1 }], points: [{ x: 0.4, y: 0.1 }, { x: 0.6, y: 0.1 }, { x: 0.6, y: 0.3 }] };
const corner = { id: "corner", floorId: "ground", x: 0, y: 0, lat: 48.78, lng: 9.18 };
const area = { id: "site", points: [{ lat: 48.77, lng: 9.17 }, { lat: 48.77, lng: 9.19 }, { lat: 48.79, lng: 9.18 }] };
const boundary = { confirmed: true, areas: [area], excluded: [{ ...area, id: "yard" }] };
const map = { floors: [ground], locations: [stage], rooms: [room, { ...room, id: "storage", name: "Storage", locationId: null }], paths: [corridor], connectors: [stairs], gps: { rotation: 15, points: [corner] }, boundary, outdoor: { plan, locations: [gate] } };
const stored = { floors: [], locations: [] };
const revision = mapRevision(stored);
const call = (body: object, id = "7") => PUT(
  new NextRequest(`https://local.dev:3443/api/admin/event/${id}/venue-map`, { method: "PUT", body: JSON.stringify({ revision, ...body }) }),
  { params: Promise.resolve({ id }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ authorized: true });
  mocks.find.mockResolvedValue({ venueMap: stored });
  mocks.update.mockResolvedValue({ count: 1 });
});

describe("PUT /api/admin/event/[id]/venue-map", () => {
  it("requires write access to the event", async () => {
    mocks.access.mockResolvedValue({ authorized: false });
    expect((await call({ map })).status).toBe(403);
    expect(mocks.access).toHaveBeenCalledWith(7, expect.any(Headers), undefined, true);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("stores a valid map", async () => {
    const response = await call({ map });
    expect(response.status).toBe(200);
    expect((await response.json()).revision).toBe(mapRevision(map));
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: 7, venueMap: { equals: stored } }, data: { venueMap: map } });
  });

  it("does not overwrite a map that has changed since the editor loaded it", async () => {
    mocks.find.mockResolvedValue({ venueMap: { ...stored, rooms: [] } });
    expect((await call({ map })).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("reports a conflict when another save wins at the same moment", async () => {
    mocks.update.mockResolvedValue({ count: 0 });
    expect((await call({ map })).status).toBe(409);
  });

  it("requires the revision", async () => {
    expect((await call({ map, revision: undefined })).status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns 404 when the event is gone", async () => {
    mocks.find.mockResolvedValue(null);
    expect((await call({ map })).status).toBe(404);
  });

  it.each([
    ["an incomplete map", {}],
    ["an unsafe id", { ...map, locations: [{ ...stage, id: "a b\"" }] }],
    ["duplicate ids", { ...map, locations: [stage, stage] }],
    ["the same id inside and outside", { ...map, outdoor: { plan, locations: [{ ...gate, id: "stage" }] } }],
    ["a spot off the plan", { ...map, locations: [{ ...stage, x: 1.2 }] }],
    ["a map without the GPS part", { ...map, gps: undefined }],
    ["a GPS point off the globe", { ...map, gps: { rotation: null, points: [{ ...corner, lng: 181 }] } }],
    ["a GPS point on an unknown floor", { ...map, gps: { rotation: null, points: [{ ...corner, floorId: "attic" }] } }],
    ["three GPS points", { ...map, gps: { rotation: null, points: [corner, { ...corner, id: "b" }, { ...corner, id: "c" }] } }],
    ["coordinates off the globe", { ...map, outdoor: { plan, locations: [{ ...gate, lat: 91 }] } }],
    ["a location on an unknown floor", { ...map, locations: [{ ...stage, floorId: "attic" }] }],
    ["a map without the rooms field", { ...map, rooms: undefined }],
    ["a room on an unknown floor", { ...map, rooms: [{ ...room, floorId: "attic", locationId: null }] }],
    ["a room for an unknown location", { ...map, rooms: [{ ...room, locationId: "nowhere" }] }],
    ["a room with two corners", { ...map, rooms: [{ ...room, points: room.points.slice(1) }] }],
    ["a room off the plan", { ...map, rooms: [{ ...room, points: [...room.points, { x: 2, y: 0 }] }] }],
    ["a room with the id of a location", { ...map, rooms: [{ ...room, id: "stage" }] }],
    ["a walkway on an unknown floor", { ...map, paths: [{ ...corridor, floorId: "attic" }] }],
    ["stairs to an unknown floor", { ...map, connectors: [{ ...stairs, stops: [{ floorId: "attic", x: 0, y: 0 }] }] }],
    ["stairs with two stops on one floor", { ...map, connectors: [{ ...stairs, stops: [stairs.stops[0], stairs.stops[0]] }] }],
    ["too many walkway points", { ...map, paths: [{ ...corridor, points: Array.from({ length: 2001 }, () => ({ x: 0, y: 0 })) }] }],
    ["a room without the entrances field", { ...map, rooms: [{ ...room, doors: undefined }] }],
    ["an entrance off the plan", { ...map, rooms: [{ ...room, doors: [{ x: 1.2, y: 0 }] }] }],
    ["a map without the boundary field", { ...map, boundary: undefined }],
    ["a boundary without a confirmation state", { ...map, boundary: { ...boundary, confirmed: undefined } }],
    ["a boundary without an area", { ...map, boundary: { ...boundary, areas: [] } }],
    ["a boundary area with two corners", { ...map, boundary: { ...boundary, areas: [{ ...area, points: area.points.slice(1) }] } }],
    ["a boundary off the globe", { ...map, boundary: { ...boundary, areas: [{ ...area, points: [...area.points, { lat: 91, lng: 9 }] }] } }],
    ["the same id for two boundary areas", { ...map, boundary: { ...boundary, excluded: [area] } }],
    ["a javascript: floor plan", { ...map, floors: [{ ...ground, url: "javascript:alert(1)" }] }],
    ["a javascript: site plan", { ...map, outdoor: { plan: { ...plan, url: "javascript:alert(1)" }, locations: [] } }],
  ])("rejects %s before writing", async (_name, broken) => {
    expect((await call({ map: broken })).status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects an invalid event id", async () => {
    expect((await call({ map }, "abc")).status).toBe(400);
  });
});
