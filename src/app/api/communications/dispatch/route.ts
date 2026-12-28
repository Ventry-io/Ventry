import { serverEnv } from "@/env/server";
import { timingSafeEqual } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { type NextRequest, NextResponse } from "next/server";
import { runDispatcher } from "@/lib/communications/dispatcher";
import { runCompanionWatch } from "@/lib/companion/watch";
import { pruneNotifications } from "@/lib/notifications";

/**
 * Manual/external trigger for the outbox worker. The server already runs it every minute
 * (src/instrumentation.ts); use this when that is disabled via COMMUNICATIONS_DISPATCH_INTERVAL_MS=0.
 * Requires `Authorization: Bearer $COMMUNICATIONS_CRON_SECRET`.
 */
export async function POST(req: NextRequest) {
  const secret = serverEnv.COMMUNICATIONS_CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Dispatcher not configured" }, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runDispatcher(appUrl());
    return NextResponse.json({ ...result, companionNotifications: await runCompanionWatch(), prunedNotifications: await pruneNotifications() });
  } catch (error) {
    console.error("Communication dispatcher failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
