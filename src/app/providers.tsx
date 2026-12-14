"use client";

import { z } from "zod";
import ThemeProvider from "./theme";

// zod probes eval support with new Function, which the page CSP blocks and reports.
if (typeof window !== "undefined") z.config({ jitless: true });

// Better-auth doesn't require a SessionProvider wrapper
// Sessions are handled internally by better-auth client
export function Providers({ children }: { children: React.ReactNode }) {
    return (
        <ThemeProvider>
            {children}
        </ThemeProvider>
    );
}
