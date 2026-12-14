import { NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";

// Fixed base URL, not the request's Host header (spoofable behind some proxies).
export function GET() {
    return NextResponse.redirect(`${appUrl()}/admin/settings?stripe=connected`);
}
