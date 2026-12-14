import { type NextRequest, NextResponse } from "next/server";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
// better-auth checks the origin of its own endpoints, and OAuth providers may post to its callbacks.
const BETTER_AUTH_PATH = /^\/api\/auth\/(?!(?:complete-profile|register-organizer)$)/;

/** Blocks state-changing API requests a browser sent from another origin: SameSite=Lax cookies still travel between sibling hosts. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (SAFE_METHODS.has(req.method) || !pathname.startsWith("/api/") || BETTER_AUTH_PATH.test(pathname)) return;

  const site = req.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") return;
  const origin = req.headers.get("origin");
  // Neither header: not a browser (webhooks, mail clients, cron), so there are no ambient cookies to abuse.
  if (!site && !origin) return;
  if (origin && URL.parse(origin)?.host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))) return;

  return NextResponse.json({ error: "Cross-origin request blocked" }, { status: 403 });
}
