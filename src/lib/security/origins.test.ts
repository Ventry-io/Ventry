import { afterEach, expect, it, vi } from "vitest";
import { getTrustedOrigins } from "./origins";

afterEach(() => vi.unstubAllEnvs());

it("production trusts only configured origins, not the dev host or localhost", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("BETTER_AUTH_URL", "https://ventry.m-loeffler.de");
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "");
  vi.stubEnv("NEXTAUTH_URL", "");
  expect(getTrustedOrigins()).toEqual(["https://ventry.m-loeffler.de"]);
});
