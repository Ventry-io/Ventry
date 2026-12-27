// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ getBot: vi.fn(), handle: vi.fn(), claim: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/telegram/bots", async (importOriginal) => ({ ...(await importOriginal<object>()), getBot: m.getBot }));
vi.mock("@/lib/telegram/webhook", () => ({ handleUpdate: m.handle }));
vi.mock("@/lib/redis", () => ({ claimOnce: m.claim, releaseClaim: m.release }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: {} }));
import { POST } from "./route";

const post = (secret: string, body = "{\"update_id\":1}") =>
  POST(new NextRequest("https://local.dev/api/webhooks/telegram/official", { method: "POST", body, headers: { "x-telegram-bot-api-secret-token": secret } }), {
    params: Promise.resolve({ bot: "official" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.getBot.mockResolvedValue({ key: "official", telegramId: 42n, webhookSecret: "right" });
  m.claim.mockResolvedValue(true);
});

describe("POST /api/webhooks/telegram/[bot]", () => {
  it("rejects a wrong secret or unknown bot", async () => {
    expect((await post("wrong")).status).toBe(401);
    m.getBot.mockResolvedValue(null);
    expect((await post("right")).status).toBe(401);
    expect(m.handle).not.toHaveBeenCalled();
  });

  it("rejects updates without a valid update_id", async () => {
    expect((await post("right", "{\"message\":{}}")).status).toBe(400);
    expect(m.handle).not.toHaveBeenCalled();
  });

  it("handles an update once per bot and update_id", async () => {
    expect((await post("right")).status).toBe(200);
    expect(m.claim).toHaveBeenCalledWith("telegram:update:42:1", 86_400);
    expect(m.handle).toHaveBeenCalledWith(expect.objectContaining({ key: "official" }), { update_id: 1 });

    m.claim.mockResolvedValue(false);
    const duplicate = await post("right");
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ ok: true, duplicate: true });
    expect(m.handle).toHaveBeenCalledTimes(1);
  });

  it("releases the claim and returns 500 so Telegram retries failed updates", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.handle.mockRejectedValue(new Error("db down"));
    expect((await post("right")).status).toBe(500);
    expect(m.release).toHaveBeenCalledWith("telegram:update:42:1");
  });
});
