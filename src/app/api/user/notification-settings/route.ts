import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma/prisma";

const select = { notifyEmail: true, notifyTelegram: true, notifyInApp: true, notifyPush: true, notifySessionReminders: true } as const;
const settingsSchema = z.object({
  notifyEmail: z.boolean(), notifyTelegram: z.boolean(), notifyInApp: z.boolean(), notifyPush: z.boolean(), notifySessionReminders: z.boolean(),
}).partial().strict();

// GET /api/user/notification-settings - the signed-in user's channels for event messages
export async function GET(req: NextRequest) {
  const session = await getSession(req.headers);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const settings = await prisma.user.findUnique({ where: { id: session.user.id }, select });
  return settings ? NextResponse.json(settings) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

// PATCH /api/user/notification-settings - toggle channels of the signed-in user
export async function PATCH(req: NextRequest) {
  const session = await getSession(req.headers);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = settingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid settings" }, { status: 400 });
  const settings = await prisma.user.update({ where: { id: session.user.id }, data: parsed.data, select });
  return NextResponse.json(settings);
}
