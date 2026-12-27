import { getSession } from "@/lib/auth/session";
import { ApplicationError, command, execute } from "@/lib/applications/engine";
import { maxFields } from "@/lib/applications/form";
import { getTrustedOrigins } from "@/lib/security/origins";
import { countRequests } from "@/lib/redis";

const maxBytes = 4_000_000;
const maxWrites = 60;

function failure(error: string, status: number, headers?: Record<string, string>) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

// Even the longest valid list (form fields) has at most maxFields entries.
function checkShape(input: unknown, depth = 0) {
  if (!input || typeof input !== "object") return;
  if (depth > 6 || (Array.isArray(input) ? input.length : Object.keys(input).length) > maxFields)
    throw new ApplicationError("Invalid application data");
  for (const value of Object.values(input)) checkShape(value, depth + 1);
}

async function readCommand(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new ApplicationError("Expected JSON");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let size = 0;
  let input: unknown;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApplicationError("Request too large", 413);
      }
      body += decoder.decode(value, { stream: true });
    }
    input = JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError("Invalid UTF-8 JSON");
  }
  checkShape(input);
  const result = command.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ApplicationError(issue.code === "custom" ? issue.message : "Invalid application data");
  }
  return result.data;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || !getTrustedOrigins().includes(origin) || (site && site !== "same-origin"))
    return failure("Untrusted request origin", 403);
  const { id } = await params;
  const eventId = Number(id);
  if (!/^[1-9]\d{0,9}$/.test(id) || eventId > 2147483647) return failure("Invalid event", 400);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return failure("Expected JSON", 415);
  if (Number(request.headers.get("content-length")) > maxBytes) return failure("Request too large", 413);
  const session = await getSession(request.headers);
  if (!session?.user.id) return failure("Please sign in", 401);
  try {
    const count = await countRequests(`applications:${session.user.id}`).catch(() => null);
    if (count === null) return failure("Service temporarily unavailable", 503, { "Retry-After": "60" });
    if (count > maxWrites) return failure("Too many requests. Try again in a minute.", 429, { "Retry-After": "60" });
    await execute(eventId, session.user.id, await readCommand(request));
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ApplicationError) return failure(error.message, error.status);
    // Keep database details, submitted answers and reviewer notes out of responses and logs.
    console.error("Application write failed", { eventId, error: error instanceof Error ? error.name : "Unknown" });
    return failure("Could not confirm save. Reload to check your application.", 500);
  }
}
