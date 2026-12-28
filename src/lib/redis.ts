import { serverEnv } from "@/env/server";
import Redis from 'ioredis';

const redisUrl = serverEnv.REDIS_URL;

let redisClient: Redis | null = null;

function getRedis() {
  if (!redisUrl) {
    throw new Error("REDIS_URL is not configured");
  }

  if (!redisClient) {
    redisClient = new Redis(redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy(times) {
        return Math.min(times * 200, 2_000);
      },
    });

    redisClient.on("error", (error) => {
      console.error("[redis] Connection error:", error.message);
    });
  }

  return redisClient;
}

async function ensureRedis() {
  const redis = getRedis();

  if (redis.status === "wait") {
    await redis.connect();
  }

  return redis;
}

export async function getOrInitProductStock(productId: string, capacity: number, currentSold: number): Promise<boolean> {
  const key = `product:${productId}:stock`;
  const redis = await ensureRedis();
  
  // Try to set the initial available stock (Capacity - Sold)
  // setnx only sets if key doesn't exist
  const available = Math.max(0, capacity - currentSold);
  await redis.setnx(key, available);
  
  // Return true to indicate client is ready
  return true;
}

export async function decrementProductStock(productId: string): Promise<boolean> {
  const key = `product:${productId}:stock`;
  const redis = await ensureRedis();
  
  // Atomic decrement
  const result = await redis.decr(key);
  
  // If result is < 0, we oversold or are empty. 
  // We should increment it back to 0 (or keep it negative to indicate depth of waitlist?)
  // Typically for a simple gatekeeper, if < 0, we rollback and fail.
  
  if (result < 0) {
    await redis.incr(key); // Rollback
    return false;
  }
  
  return true;
}

export async function incrementProductStock(productId: string): Promise<void> {
    const key = `product:${productId}:stock`;
    const redis = await ensureRedis();
    await redis.incr(key);
}

export async function clearProductStock(productId: string): Promise<void> {
    const key = `product:${productId}:stock`;
    const redis = await ensureRedis();
    await redis.del(key);
}

/**
 * Marks `key` as taken for `ttlSeconds`; false when it already was. Fails open (true) without Redis,
 * so callers must tolerate the rare duplicate.
 */
export async function claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
  if (!redisUrl) return true;
  try {
    const redis = await ensureRedis();
    return (await redis.set(key, "1", "EX", ttlSeconds, "NX")) === "OK";
  } catch (error) {
    console.warn("[redis] claimOnce failed, continuing without dedupe:", error instanceof Error ? error.message : error);
    return true;
  }
}

export async function releaseClaim(key: string): Promise<void> {
  if (!redisUrl) return;
  try {
    await (await ensureRedis()).del(key);
  } catch {
    // The claim expires on its own.
  }
}

export function isRedisConfigured() {
  return Boolean(redisUrl);
}

/** Reuses the shared client, so health checks never open extra connections. */
export async function pingRedis(): Promise<boolean> {
  if (!redisUrl) {
    throw Object.assign(new Error("REDIS_URL is not configured"), { code: "REDIS_NOT_CONFIGURED" });
  }
  const redis = await ensureRedis();
  return (await redis.ping()) === "PONG";
}

export async function publishMessage(channel: string, message: string): Promise<void> {
  const redis = await ensureRedis();
  await redis.publish(channel, message);
}

/** Subscriber connections cannot run normal commands, so they get their own connection. */
export async function createSubscriber(): Promise<Redis> {
  const subscriber = getRedis().duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
  subscriber.on("error", (error) => {
    console.error("[redis] Subscriber error:", error.message);
  });
  if (subscriber.status === "wait") {
    await subscriber.connect();
  }
  return subscriber;
}

// Per-minute counters. Single-process deployments without Redis use the same fixed window locally.
const counts = new Map<string, number>();
let currentMinute = 0;
export async function countRequests(key: string) {
  const minute = Math.floor(Date.now() / 60_000);
  if (redisUrl) {
    const redis = await ensureRedis();
    const bucket = `requests:${minute}:${key}`;
    const result = await redis.multi().incr(bucket).expire(bucket, 120).exec();
    if (!result || result[0][0] || result[1][0] || typeof result[0][1] !== "number")
      throw new Error("Request counter unavailable");
    return result[0][1];
  }
  if (minute !== currentMinute) {
    counts.clear();
    currentMinute = minute;
  }
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  return count;
}
