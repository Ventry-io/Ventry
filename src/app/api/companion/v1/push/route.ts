import type { NextRequest } from "next/server";
import { z } from "zod";
import type { PushStatus } from "@/lib/companion/contract";
import { clockIn } from "@/lib/companion/program";
import { companionJson, companionSession } from "@/lib/companion/server";
import { prisma } from "@/lib/prisma/prisma";
import { isPushEndpoint } from "@/lib/push/endpoint";
import { pushConfig } from "@/lib/push/send";

const MAX_DEVICES = 10;
const endpoint = z.string().max(1000).refine(isPushEndpoint, "Unknown push service");
const base64url = /^[A-Za-z0-9_-]+={0,2}$/;
const subscriptionSchema = z.object({
  endpoint,
  // An uncompressed P-256 point and 16 random bytes.
  keys: z.object({
    p256dh: z.string().regex(base64url).refine(key => Buffer.from(key, "base64url").length === 65),
    auth: z.string().regex(base64url).refine(key => Buffer.from(key, "base64url").length === 16),
  }).strict(),
  timeZone: z.string().max(64).refine(zone => clockIn(zone, new Date()) !== null, "Unknown time zone"),
}).strict();

// GET /api/companion/v1/push - the key that browsers need to subscribe, null if this deployment has no push
export async function GET(req: NextRequest) {
  const { denied } = await companionSession(req);
  if (denied) return denied;
  return companionJson({ publicKey: pushConfig()?.publicKey ?? null } satisfies PushStatus);
}

// POST /api/companion/v1/push - register this browser for the signed-in user, until this session ends
export async function POST(req: NextRequest) {
  const { userId, sessionId, denied } = await companionSession(req);
  if (denied) return denied;
  if (!pushConfig()) return companionJson({ error: "Push messages are not available" }, 503);
  const parsed = subscriptionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return companionJson({ error: "Invalid subscription" }, 400);
  const { endpoint, keys: { p256dh, auth }, timeZone } = parsed.data;
  const device = { userId, sessionId, p256dh, auth, timeZone };
  await prisma.$transaction(async tx => {
    // One browser has one endpoint, so a new account on the same device takes it over from the old one.
    await tx.pushSubscription.upsert({ where: { endpoint }, create: { endpoint, ...device }, update: device });
    const old = await tx.pushSubscription.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, skip: MAX_DEVICES, select: { id: true } });
    if (old.length) await tx.pushSubscription.deleteMany({ where: { id: { in: old.map(({ id }) => id) } } });
  });
  return companionJson({ subscribed: true });
}

// DELETE /api/companion/v1/push - stop push messages to this browser
export async function DELETE(req: NextRequest) {
  const { userId, denied } = await companionSession(req);
  if (denied) return denied;
  const parsed = z.object({ endpoint }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return companionJson({ error: "Invalid subscription" }, 400);
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint: parsed.data.endpoint } });
  return companionJson({ subscribed: false });
}
