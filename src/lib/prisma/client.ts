import { BRAND_NAME } from "@/lib/brand";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { withAccelerate } from "@prisma/extension-accelerate";
import type { PoolConfig } from "pg";
import { queryHealthExtension } from "./query-health";

const accelerateFetch: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    cache: "no-store",
  });

export function createPrismaClient(): PrismaClient {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  if (isAccelerateUrl(databaseUrl)) {
    return new PrismaClient({ accelerateUrl: databaseUrl })
      .$extends(withAccelerate({ fetch: accelerateFetch }))
      .$extends(queryHealthExtension) as unknown as PrismaClient;
  }

  const adapter = new PrismaPg(poolConfig(databaseUrl));
  return new PrismaClient({ adapter }).$extends(queryHealthExtension) as unknown as PrismaClient;
}

/**
 * pg.Pool settings for direct PostgreSQL. One pool per process (see prisma.ts), so the server-wide
 * connection count is DATABASE_POOL_MAX × running containers; keep that below max_connections.
 */
export function poolConfig(connectionString: string, brand = BRAND_NAME): PoolConfig {
  if (brand !== "Venuva") return { connectionString };

  const max = Number(process.env.DATABASE_POOL_MAX);
  return {
    connectionString,
    max: Number.isInteger(max) && max > 0 ? max : 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    // Server-side limits, so a hung query or forgotten transaction cannot hold locks forever.
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 60_000,
  };
}

function isAccelerateUrl(databaseUrl: string): boolean {
  return databaseUrl.startsWith("prisma://") || databaseUrl.startsWith("prisma+postgres://");
}
