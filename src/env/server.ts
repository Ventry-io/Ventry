import type { z } from "zod";
import { type Definition, type Definitions, definitions } from "./definitions";

type ServerName = Exclude<keyof Definitions, `NEXT_PUBLIC_${string}`>;
type Value<D> = D extends { schema: z.ZodType<infer T> } ? (D extends { default: string } ? T : T | undefined) : never;
export type ServerEnv = { readonly [K in ServerName]: Value<Definitions[K]> };

/**
 * Typed view of the server variables in `source`. Reads happen on access. An empty or whitespace-only value counts as unset. An unset or
 * malformed value yields the default, or undefined without one. Startup validation has already reported malformed values.
 */
export function createServerEnv(source: Record<string, string | undefined>): ServerEnv {
  return new Proxy({} as ServerEnv, {
    get(_target, name) {
      if (typeof name !== "string" || !Object.hasOwn(definitions, name)) return undefined;
      const definition: Definition = definitions[name as keyof Definitions];
      // The bundler inlines public variables, so process.env does not have them at runtime.
      if (name.startsWith("NEXT_PUBLIC_")) throw new Error(`Read ${name} through @/env/client`);
      for (const raw of [source[name], definition.default]) {
        const parsed = raw?.trim() ? definition.schema.safeParse(raw) : null;
        if (parsed?.success) return parsed.data;
      }
      return undefined;
    },
  });
}

/** Server only. Never pass this object, or a secret from it, to a client component. */
export const serverEnv = createServerEnv(process.env);
