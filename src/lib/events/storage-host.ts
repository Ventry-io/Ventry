import { serverEnv } from "@/env/server";

/** Server only. Client components import page-css.ts, so this must not live there. */
export function storageHost(): string | null {
  try {
    return serverEnv.SUPABASE_URL ? new URL(serverEnv.SUPABASE_URL).host : null;
  } catch {
    return null;
  }
}
