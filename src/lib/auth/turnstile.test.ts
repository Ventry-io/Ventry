import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { turnstileSiteKey, verifyTurnstile } from "./turnstile";

const headers = new Headers({ "x-captcha-response": "widget-token" });
beforeEach(() => {
  vi.stubEnv("TURNSTILE_ENABLED", "true");
  vi.stubEnv("TURNSTILE_SITE_KEY", "site");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
  vi.stubEnv("TURNSTILE_HOSTNAMES", "local.dev");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Turnstile verification", () => {
  it("is off only with an explicit TURNSTILE_ENABLED=false, also in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TURNSTILE_ENABLED", "false");
    expect(await verifyTurnstile()).toBe(true);
    expect(turnstileSiteKey()).toBeNull();
  });
  it.each(["", "TRUE", "0", "yes"])("rejects requests with a missing or malformed flag: %j", async (flag) => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    vi.stubEnv("TURNSTILE_ENABLED", flag);
    expect(await verifyTurnstile(headers)).toBe(false);
    expect(turnstileSiteKey()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    [["TURNSTILE_SITE_KEY"]],
    [["TURNSTILE_SECRET_KEY"]],
    [["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]],
    [["TURNSTILE_HOSTNAMES"]],
  ])("rejects requests without %j", async (names) => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    for (const name of names) vi.stubEnv(name, "");
    expect(await verifyTurnstile(headers)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("reads the public key per request, never the secret", () => {
    expect(turnstileSiteKey()).toBe("site");
    vi.stubEnv("TURNSTILE_SITE_KEY", "other-stack");
    expect(turnstileSiteKey()).toBe("other-stack");
  });
  it("rejects missing or oversized tokens without a network call", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect(await verifyTurnstile()).toBe(false);
    expect(await verifyTurnstile(new Headers({ "x-captcha-response": "x".repeat(2049) }))).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("verifies the token server-side", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ success: true, action: "authenticate", hostname: "local.dev" }));
    vi.stubGlobal("fetch", fetch);
    expect(await verifyTurnstile(headers)).toBe(true);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ secret: "secret", response: "widget-token" });
  });
  it("accepts Cloudflare test-key responses, which carry no action", async () => {
    vi.stubEnv("TURNSTILE_HOSTNAMES", "example.com");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ success: true, hostname: "example.com", metadata: { result_with_testing_key: true } })));
    expect(await verifyTurnstile(headers)).toBe(true);
  });
  it.each([
    { success: false, "error-codes": ["invalid-input-response"] },
    { success: false, "error-codes": ["timeout-or-duplicate"] },
    { success: true, action: "other", hostname: "local.dev" },
    { success: true, action: "authenticate", hostname: "untrusted.example" },
    { success: true },
  ])("rejects invalid, expired, reused or mismatched responses: %j", async result => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(result)));
    expect(await verifyTurnstile(headers)).toBe(false);
  });
  it("fails closed on timeout, HTTP errors and malformed provider responses", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error("Timeout"))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ success: true, action: "authenticate", hostname: "local.dev" }, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 3; i++) expect(await verifyTurnstile(headers)).toBe(false);
  });
});
