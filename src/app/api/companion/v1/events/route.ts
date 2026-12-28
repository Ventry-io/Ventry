import type { NextRequest } from "next/server";
import { companionJson, companionSession, loadCompanionEvents } from "@/lib/companion/server";

// GET /api/companion/v1/events - events that the signed-in user is registered for, until shortly after they end
export async function GET(req: NextRequest) {
  const { userId, denied } = await companionSession(req);
  if (denied) return denied;
  return companionJson(await loadCompanionEvents(userId));
}
