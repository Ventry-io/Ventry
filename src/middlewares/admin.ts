import { checkAdminAuth } from "@/lib/auth/admin";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const middleware = async (req: NextRequest) => {
    const { pathname } = req.nextUrl;
    if(!pathname.startsWith("/api/admin") && !pathname.startsWith("/admin")) return NextResponse.next();

    if(pathname.startsWith("/admin")) {

        const { adminId } = await checkAdminAuth(req.headers);
        if(!adminId) {
            // Rewrite to the unauthorized page while keeping the URL unchanged in the browser
            return NextResponse.rewrite(new URL("/unauthorized", req.url));
        }
        return NextResponse.next();
    }

    // Security: Check for better-auth session token
    // Note: We use VENTRY prefix as defined in auth.ts
    const sessionToken = req.cookies.get("VENTRY.session_token")?.value || 
                        req.cookies.get("__Secure-VENTRY.session_token")?.value ||
                        req.cookies.get("better-auth.session_token")?.value || 
                        req.cookies.get("__Secure-better-auth.session_token")?.value;
    
    if (!sessionToken) {
        // No X-RateLimit-* headers: no limiter runs here, fake ones misreport protection (#191).
        const response = NextResponse.json({ 
            error: "Unauthorized - Please log in",
            code: "MISSING_SESSION" 
        }, { status: 401 });
        
        return response;
    }

    // Security: Add security headers
    const response = NextResponse.next();
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("X-XSS-Protection", "1; mode=block");
    
    // Let the API routes handle the detailed admin authorization (isAdmin check)
    return response;
    
}

export { middleware };