// @vitest-environment node
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./sameOrigin";

const request = (path: string, headers: Record<string, string>, method = "POST") =>
  new NextRequest(`https://venuva.dog${path}`, { method, headers: { host: "venuva.dog", ...headers } });
const status = (...args: Parameters<typeof request>) => middleware(request(...args))?.status ?? 200;

describe("sameOrigin middleware", () => {
  it.each([
    ["a sibling host", { origin: "https://pr-7.dev.venuva.dog", "sec-fetch-site": "same-site" }],
    ["another site", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }],
    ["a sibling host on a browser without fetch metadata", { origin: "https://dev.venuva.dog" }],
    ["an opaque origin", { origin: "null" }],
    ["a browser request without an origin", { "sec-fetch-site": "same-site" }],
  ])("blocks a POST from %s", (_name, headers) => {
    expect(status("/api/event/8/cancel", headers)).toBe(403);
  });

  it.each(["PUT", "PATCH", "DELETE"])("blocks a cross-origin %s", (method) => {
    expect(status("/api/user", { origin: "https://dev.venuva.dog" }, method)).toBe(403);
  });

  it.each([
    ["the app itself", { origin: "https://venuva.dog", "sec-fetch-site": "same-origin" }],
    ["the app itself on a browser without fetch metadata", { origin: "https://venuva.dog" }],
    ["the app behind a proxy that rewrites Host", { origin: "https://venuva.dog", host: "127.0.0.1:5000", "x-forwarded-host": "venuva.dog" }],
    ["a webhook or mail client", {}],
  ])("allows a POST from %s", (_name, headers) => {
    expect(status("/api/event/8/cancel", headers)).toBe(200);
  });

  it("leaves reads alone", () => {
    expect(status("/api/event", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }, "GET")).toBe(200);
  });

  it("leaves better-auth endpoints to better-auth, but not the custom routes next to them", () => {
    const provider = { origin: "https://oauth.telegram.org", "sec-fetch-site": "cross-site" };
    expect(status("/api/auth/oauth2/callback/telegram", provider)).toBe(200);
    expect(status("/api/auth/complete-profile", provider)).toBe(403);
    expect(status("/api/auth/register-organizer", provider)).toBe(403);
  });
});
