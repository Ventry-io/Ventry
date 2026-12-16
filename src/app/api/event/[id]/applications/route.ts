import { getSession } from "@/lib/auth/session";
import { ApplicationError, command, execute } from "@/lib/applications/engine";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession(request.headers);
  if (!session?.user.id) return Response.json({ error: "Please sign in" }, { status: 401 });
  const eventId = Number((await params).id);
  if (!Number.isSafeInteger(eventId) || eventId < 1 || eventId > 2147483647)
    return Response.json({ error: "Invalid event" }, { status: 400 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return Response.json({ error: "Expected JSON" }, { status: 415 });
  try {
    const reader = request.body?.getReader();
    const decoder = new TextDecoder();
    let body = "",
      size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4000000) throw new ApplicationError("Request too large", 413);
      body += decoder.decode(value, { stream: true });
    }
    const result = command.safeParse(JSON.parse(body + decoder.decode()));
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new ApplicationError([issue.path.join("."), issue.message].join(" "));
    }
    await execute(eventId, session.user.id, result.data);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON" }, { status: 400 });
    if (error instanceof ApplicationError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
