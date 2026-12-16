import { afterEach, describe, expect, it, vi } from "vitest";
import { poolConfig } from "./client";

describe("poolConfig", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the original PostgreSQL defaults for Ventry", () => {
    vi.stubEnv("DATABASE_POOL_MAX", "4");
    expect(poolConfig("postgresql://db", "Ventry")).toEqual({ connectionString: "postgresql://db" });
  });

  it("sets pool size and timeouts for direct PostgreSQL", () => {
    vi.stubEnv("DATABASE_POOL_MAX", "");
    expect(poolConfig("postgresql://u:p@db:5432/x", "Venuva")).toMatchObject({
      connectionString: "postgresql://u:p@db:5432/x",
      max: 10,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 30_000,
      idle_in_transaction_session_timeout: 60_000,
    });
  });

  it("honours a valid DATABASE_POOL_MAX and ignores invalid ones", () => {
    vi.stubEnv("DATABASE_POOL_MAX", "4");
    expect(poolConfig("postgresql://x", "Venuva").max).toBe(4);
    vi.stubEnv("DATABASE_POOL_MAX", "-1");
    expect(poolConfig("postgresql://x", "Venuva").max).toBe(10);
    vi.stubEnv("DATABASE_POOL_MAX", "abc");
    expect(poolConfig("postgresql://x", "Venuva").max).toBe(10);
  });
});
