import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = new Map<string, { id: string; identifier: string; value: string; expiresAt: Date }>();
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: {
    verification: {
      deleteMany: vi.fn(async ({ where }) => {
        const hit = [...rows.values()].filter((r) => (where.id ? r.id === where.id : r.value === where.value));
        for (const r of hit) rows.delete(r.id);
        return { count: hit.length };
      }),
      create: vi.fn(async ({ data }) => rows.set(data.identifier, { id: data.identifier, ...data })),
      findFirst: vi.fn(async ({ where }) => rows.get(where.identifier) ?? null),
    },
  },
}));

import { consumeLinkToken, createLinkToken } from "./link";

describe("telegram link codes", () => {
  beforeEach(() => rows.clear());

  it("only redeems on the bot that issued the link", async () => {
    const code = await createLinkToken("victim", "org-bot");
    expect(await consumeLinkToken(code, "official")).toBeNull();
    expect(await consumeLinkToken(code, "org-bot")).toBe("victim");
    expect(await consumeLinkToken(code, "org-bot")).toBeNull();
  });
});
