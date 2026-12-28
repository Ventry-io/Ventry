import { APP_ENVS, type AppEnv, type Context, DEPLOYED, type Phase, entries, isPlaceholder } from "./definitions";

export type Issue = { name: string; reason: string };
export type Report = { phase: Phase; appEnv: AppEnv | null; issues: Issue[] };

/** Checks every variable of a phase and collects all problems. Issues hold names and reasons, never values. */
export function validateEnv(phase: Phase, source: Record<string, string | undefined> = process.env): Report {
  // A value of only whitespace counts as unset. Any other value stays exactly as it is.
  const get = (name: string) => (source[name]?.trim() ? source[name] : undefined);
  const appEnv = APP_ENVS.find((name) => name === get("APP_ENV")) ?? null;
  // Without a valid APP_ENV, the strictest rules apply so that one run still reports everything.
  const context: Context = { appEnv: appEnv ?? "production", get };
  const issues: Issue[] = [];

  for (const [name, definition] of entries) {
    if (!(definition.phases ?? ["runtime"]).includes(phase)) continue;
    const value = get(name);
    const add = (reason: string) => issues.push({ name, reason });

    if (value === undefined) {
      if (definition.requiredIn?.includes(context.appEnv)) add("is missing");
      else if (definition.requiredWhen?.test(context)) add(`is missing. ${definition.requiredWhen.text}`);
      continue;
    }
    if (definition.environments && !definition.environments.includes(context.appEnv)) {
      add(`must not be set in ${appEnv ?? "production"}. Allowed in: ${definition.environments.join(", ")}`);
      continue;
    }
    if (DEPLOYED.includes(context.appEnv) && isPlaceholder(value)) {
      add("is a known placeholder");
      continue;
    }
    const parsed = definition.schema.safeParse(value);
    const reason = parsed.success ? definition.check?.(value, context) : parsed.error.issues[0]?.message ?? "is invalid";
    if (reason) add(reason);
  }
  return { phase, appEnv, issues };
}

export function formatReport({ phase, appEnv, issues }: Report): string {
  const target = `${phase} configuration for ${appEnv ?? "an unknown environment (APP_ENV is missing or invalid)"}`;
  if (!issues.length) return `Environment check passed: ${target}.`;
  return [`Environment check failed: ${target}.`, ...issues.map(({ name, reason }) => `  ${name} ${reason}`)].join("\n");
}
