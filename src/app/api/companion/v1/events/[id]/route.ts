import type { NextRequest } from "next/server";
import { companionJson, companionSession, loadCompanionBundle } from "@/lib/companion/server";

// GET /api/companion/v1/events/[id] - own ticket, program and saved sessions of one event
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId, denied } = await companionSession(req);
  if (denied) return denied;
  const id = Number((await params).id);
  const bundle = Number.isInteger(id) && id > 0 && id < 2 ** 31 ? await loadCompanionBundle(userId, id) : null;
  return bundle ? companionJson(bundle) : companionJson({ error: "Not found" }, 404);
}
