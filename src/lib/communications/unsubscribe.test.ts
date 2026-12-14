import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma/prisma", () => ({ prisma: { registration: { update } } }));
const getSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/session", () => ({ getSession }));

import { unsubscribeHandlers, unsubscribeLinks, verifyUnsubscribeToken } from "./unsubscribe";

const community = unsubscribeHandlers("community", { communityNotifications: false });

describe("unsubscribe links", () => {
  beforeEach(() => { update.mockReset(); update.mockResolvedValue({ eventId: 7 }); getSession.mockResolvedValue(null); });

  it("GET only forwards to the confirmation page (#172.5)", async () => {
    const res = community.GET(new NextRequest("https://ventry.test/api/community/unsubscribe?registrationId=r1&token=t"));
    expect(res.headers.get("location")).toContain("/unsubscribe?registrationId=r1&token=t&scope=community");
    expect(update).not.toHaveBeenCalled();
  });

  it("POST refuses a missing or foreign-scope token (#192)", async () => {
    const marketing = new URL(unsubscribeLinks("https://ventry.test", "r1", "marketing").oneClick);
    const res = await community.POST(new NextRequest(`https://ventry.test/api/community/unsubscribe${marketing.search}`, { method: "POST" }));
    expect(res.status).toBe(400);
    expect((await community.POST(new NextRequest("https://ventry.test/api/community/unsubscribe?registrationId=r1", { method: "POST" }))).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it("POST with a valid token unsubscribes", async () => {
    const link = new URL(unsubscribeLinks("https://ventry.test", "r1", "community").oneClick);
    expect(verifyUnsubscribeToken("r1", link.searchParams.get("token") ?? "", "community")).toBe(true);
    const res = await community.POST(new NextRequest(link, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } }));
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { communityNotifications: false }, select: { eventId: true } });
  });
  it("POST without a token (mails from before signed links) only works for the signed-in owner", async () => {
    getSession.mockResolvedValue({ user: { id: "u1" } });
    const res = await community.POST(new NextRequest("https://ventry.test/api/community/unsubscribe?registrationId=r1", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ where: { id: "r1", userId: "u1" }, data: { communityNotifications: false }, select: { eventId: true } });
  });
});
