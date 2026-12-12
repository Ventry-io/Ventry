// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/prisma/prisma", () => ({ prisma: {} }));
import { BOT_TOKEN, botIdFromToken, decryptSecret, encryptSecret, safeEqual } from "./bots";

process.env.BETTER_AUTH_SECRET ??= "test-secret";
const token = "123456789:AAH-abcdefghijklmnopqrstuvwxyz_0123";

describe("telegram bot helpers", () => {
  it("round-trips encrypted tokens and rejects tampering", () => {
    const box = encryptSecret(token);
    expect(box).not.toContain(token);
    expect(decryptSecret(box)).toBe(token);
    const [iv, tag, data] = box.split(".");
    expect(() => decryptSecret([iv, tag, `${data.slice(0, -2)}AA`].join("."))).toThrow();
  });
  it("parses bot tokens", () => {
    expect(BOT_TOKEN.test(token)).toBe(true);
    expect(BOT_TOKEN.test("123:short")).toBe(false);
    expect(botIdFromToken(token)).toBe(123456789n);
  });
  it("compares secrets", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
