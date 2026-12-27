// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const official = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/admin", () => ({ checkAdminAuth: vi.fn() }));
vi.mock("./bots", () => ({ officialBot: official }));
import { organizationChatsWhere } from "./organization";

describe("organizationChatsWhere", () => {
  it("only includes groups/channels a member added, via the own or official bot", () => {
    official.mockReturnValue({ telegramId: 1n });
    expect(organizationChatsWhere("org1", { telegramId: 2n })).toEqual({
      type: { not: "PRIVATE" },
      botId: { in: [2n, 1n] },
      user: { adminProfile: { organizationMemberships: { some: { organizationId: "org1" } } } },
    });
  });
  it("matches nothing when no bot is configured", () => {
    official.mockReturnValue(null);
    expect(organizationChatsWhere("org1", null).botId).toEqual({ in: [] });
  });
});
