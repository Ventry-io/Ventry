import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { definitions, entries } from "./definitions";
import { checkRepository, generateTemplates } from "./repository";
import { createServerEnv } from "./server";
import { TEMPLATES, renderTemplate } from "./templates";
import { formatReport, validateEnv } from "./validate";

const base = {
  APP_ENV: "production", BETTER_AUTH_URL: "https://ventry.test", BETTER_AUTH_SECRET: "a-real-secret",
  DATABASE_URL: "postgresql://u:p@db:5432/ventry", TURNSTILE_ENABLED: "false",
};
const turnstile = { TURNSTILE_ENABLED: "true", TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "turnstile-key", TURNSTILE_HOSTNAMES: "ventry.test,www.ventry.test" };
const names = (values: Record<string, string>, phase: "build" | "runtime" = "runtime") =>
  validateEnv(phase, { ...base, ...values }).issues.map(({ name }) => name);

describe("runtime validation", () => {
  it("accepts a complete configuration", () => {
    expect(names({})).toEqual([]);
    expect(names(turnstile)).toEqual([]);
  });

  it("reports every missing variable in one run", () => {
    expect(validateEnv("runtime", {}).issues.map(({ name }) => name))
      .toEqual(["APP_ENV", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "DATABASE_URL", "TURNSTILE_ENABLED"]);
  });

  it.each(["", "TRUE", "1", "yes"])("rejects TURNSTILE_ENABLED=%j", (value) => {
    expect(names({ TURNSTILE_ENABLED: value })).toEqual(["TURNSTILE_ENABLED"]);
  });

  it.each([
    [{ TURNSTILE_SITE_KEY: "" }, ["TURNSTILE_SITE_KEY"]],
    [{ TURNSTILE_SECRET_KEY: "" }, ["TURNSTILE_SECRET_KEY"]],
    [{ TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "" }, ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]],
    [{ TURNSTILE_HOSTNAMES: "" }, ["TURNSTILE_HOSTNAMES"]],
    [{ TURNSTILE_HOSTNAMES: " , " }, ["TURNSTILE_HOSTNAMES"]],
    [{ TURNSTILE_HOSTNAMES: "https://ventry.test" }, ["TURNSTILE_HOSTNAMES"]],
    [{ TURNSTILE_HOSTNAMES: "*.ventry.test" }, ["TURNSTILE_HOSTNAMES"]],
  ])("requires the full Turnstile group: %j", (values, expected) => {
    expect(names({ ...turnstile, ...values })).toEqual(expected);
  });

  it("applies environment-specific rules", () => {
    expect(names({ BETTER_AUTH_URL: "http://ventry.test" })).toEqual(["BETTER_AUTH_URL"]);
    expect(names({ APP_ENV: "local", BETTER_AUTH_URL: "http://localhost:3000" })).toEqual([]);
    expect(names({ BETTER_AUTH_SECRET: "build-placeholder" })).toEqual(["BETTER_AUTH_SECRET"]);
    expect(names({ OAUTH_PROXY_SECRET: "p".repeat(32) })).toEqual(["OAUTH_PROXY_SECRET"]);
    expect(names({ APP_ENV: "staging", OAUTH_PROXY_SECRET: "short" })).toEqual(["OAUTH_PROXY_SECRET"]);
  });

  // Every variable that a deployment needs, with a complete configuration around it.
  const full = { ...base, ...turnstile, NEXT_PUBLIC_BRAND_NAME: "Ventry" };
  const triggers: Record<string, Record<string, string>> = {
    GOOGLE_CLIENT_ID: { GOOGLE_CLIENT_SECRET: "x" }, GOOGLE_CLIENT_SECRET: { GOOGLE_CLIENT_ID: "x" },
    GITHUB_CLIENT_ID: { GITHUB_CLIENT_SECRET: "x" }, GITHUB_CLIENT_SECRET: { GITHUB_CLIENT_ID: "x" },
    OAUTH_PROXY_SECRET: { APP_ENV: "staging", OAUTH_PROXY_PRODUCTION_URL: "https://callback.test" },
    JWT_PRIVATE_KEY: { JWT_PUBLIC_KEY: "x" }, JWT_PUBLIC_KEY: { JWT_PRIVATE_KEY: "x" },
    SMTP_HOST: { SMTP_USER: "x", SMTP_PASS: "x" }, SMTP_USER: { SMTP_PASS: "x", SMTP_HOST: "x", SMTP_FROM: "x" },
    SMTP_PASS: { SMTP_USER: "x", SMTP_HOST: "x", SMTP_FROM: "x" }, SMTP_FROM: { SMTP_HOST: "x" },
    COMMUNICATIONS_CRON_SECRET: { COMMUNICATIONS_DISPATCH_INTERVAL_MS: "0" },
    SUPABASE_URL: { SUPABASE_API_KEY: "x" }, SUPABASE_API_KEY: { SUPABASE_URL: "https://x.test", SUPABASE_BUCKET_ID: "x" },
    SUPABASE_BUCKET_ID: { SUPABASE_URL: "https://x.test", SUPABASE_API_KEY: "x" },
    STRIPE_SECRET_KEY: { STRIPE_WEBHOOK_SECRET: "x" }, STRIPE_WEBHOOK_SECRET: { STRIPE_SECRET_KEY: "x" },
    TELEGRAM_BOT_TOKEN: { TELEGRAM_BOT_USERNAME: "x", TELEGRAM_WEBHOOK_SECRET: "x" },
    TELEGRAM_BOT_USERNAME: { TELEGRAM_BOT_TOKEN: "x", TELEGRAM_WEBHOOK_SECRET: "x" },
    TELEGRAM_WEBHOOK_SECRET: { TELEGRAM_BOT_TOKEN: "x", TELEGRAM_BOT_USERNAME: "x" },
    TELEGRAM_LOGIN_CLIENT_ID: { TELEGRAM_LOGIN_CLIENT_SECRET: "x" }, TELEGRAM_LOGIN_CLIENT_SECRET: { TELEGRAM_LOGIN_CLIENT_ID: "x" },
    VAPID_PUBLIC_KEY: { VAPID_PRIVATE_KEY: "x" }, VAPID_PRIVATE_KEY: { VAPID_PUBLIC_KEY: "x" },
  };
  const needed = entries.filter(([, { requiredIn, requiredWhen }]) => requiredIn || requiredWhen);

  it.each(needed.map(([name]) => name))("rejects a missing, empty, blank or placeholder %s", (name) => {
    const definition = definitions[name] as (typeof needed)[number][1];
    const phase = definition.phases?.[0] ?? "runtime";
    const reasons = (value: string | undefined) =>
      validateEnv(phase, { ...full, ...triggers[name], [name]: value }).issues.filter((issue) => issue.name === name).map(({ reason }) => reason);
    for (const value of [undefined, "", " ", " \t\r\n "]) expect(reasons(value), JSON.stringify(value)).toEqual([expect.stringMatching(/^is missing/)]);
    // Without a valid APP_ENV the strictest rules apply, so its own placeholder is caught as well.
    for (const value of ["replace-me", " Replace-Me ", "\tCHANGEME\n", " build-placeholder "]) expect(reasons(value), JSON.stringify(value)).toEqual(["is a known placeholder"]);
  });

  it("keeps the original value of a valid secret", () => {
    const secret = " pass phrase with spaces ";
    expect(names({ BETTER_AUTH_SECRET: secret })).toEqual([]);
    expect(createServerEnv({ BETTER_AUTH_SECRET: secret }).BETTER_AUTH_SECRET).toBe(secret);
    const blank = createServerEnv({ BETTER_AUTH_SECRET: "  ", SMTP_PORT: " " });
    expect([blank.BETTER_AUTH_SECRET, blank.SMTP_PORT]).toEqual([undefined, 587]);
  });

  it("requires related variables together", () => {
    expect(names({ GOOGLE_CLIENT_ID: "id" })).toEqual(["GOOGLE_CLIENT_SECRET"]);
    expect(names({ STRIPE_SECRET_KEY: "sk" })).toEqual(["STRIPE_WEBHOOK_SECRET"]);
    expect(names({ COMMUNICATIONS_DISPATCH_INTERVAL_MS: "0" })).toEqual(["COMMUNICATIONS_CRON_SECRET"]);
  });

  it("checks build inputs separately", () => {
    expect(names({}, "build")).toEqual(["NEXT_PUBLIC_BRAND_NAME"]);
    expect(names({ NEXT_PUBLIC_BRAND_NAME: "Ventry" }, "build")).toEqual([]);
  });

  it("never puts a value into the report", () => {
    const sentinel = "SENTINEL-c4f1";
    const everything = Object.fromEntries(entries.map(([name]) => [name, sentinel]));
    for (const phase of ["build", "runtime"] as const) {
      for (const appEnv of [sentinel, "production", "staging", "local"]) {
        const report = validateEnv(phase, { ...everything, APP_ENV: appEnv });
        expect(report.issues.length).toBeGreaterThan(0);
        expect(formatReport(report)).not.toContain(sentinel);
      }
    }
  });
});

describe("serverEnv", () => {
  it("converts values and falls back to defaults", () => {
    const env = createServerEnv({ SMTP_SECURE: "true", DATABASE_POOL_MAX: "abc", SMTP_PORT: "", TURNSTILE_HOSTNAMES: "a.test, b.test" });
    expect(env.SMTP_SECURE).toBe(true);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.SMTP_PORT).toBe(587);
    expect(env.TURNSTILE_HOSTNAMES).toEqual(["a.test", "b.test"]);
    expect(env.TURNSTILE_ENABLED).toBeUndefined();
  });

  it("refuses public names, which only exist at build time", () => {
    expect(() => (createServerEnv({}) as unknown as Record<string, unknown>).NEXT_PUBLIC_BRAND_NAME).toThrow(/env\/client/);
  });
});

describe("templates", () => {
  it.each(TEMPLATES)("$path is deterministic and holds no value for secrets", (template) => {
    const content = renderTemplate(template);
    expect(renderTemplate(template)).toBe(content);
    for (const [, name, value] of content.matchAll(/^([A-Z0-9_]*(?:SECRET|PASS|PASSWORD|API_KEY|TOKEN|PRIVATE_KEY))=(.*)$/gm)) {
      expect(value, name).toBe("");
    }
  });
});

describe("repository check", () => {
  const files = ["Dockerfile", ".github/workflows/deploy.yml", ".github/workflows/pr-docker-build.yml", ".docker/docker-compose.dev.yml",
    ".docker/docker-compose.main.yml", ".docker/venuva/docker-compose.dev.yml", ".docker/venuva/docker-compose.main.yml",
    ".docker/preview/docker-compose.preview.yml", ".docker/preview/app.env.example"];
  let copy: string;
  beforeAll(() => {
    copy = mkdtempSync(join(tmpdir(), "ventry-env-"));
    for (const path of files) cpSync(join(process.cwd(), path), join(copy, path), { recursive: true });
    generateTemplates(copy);
  });
  afterAll(() => rmSync(copy, { recursive: true, force: true }));

  const withChange = (path: string, change: (content: string) => string) => {
    const file = join(copy, path);
    const original = readFileSync(file, "utf8");
    const changed = change(original);
    expect(changed).not.toBe(original);
    writeFileSync(file, changed);
    try {
      return checkRepository(copy).join("\n");
    } finally {
      writeFileSync(file, original);
    }
  };
  const withVariable = (phases?: ("build" | "runtime")[]) =>
    checkRepository(copy, [...entries, ["SYNTHETIC", { section: "misc", description: "Synthetic.", schema: z.string(), phases }]]);

  it("passes for this repository and generates nothing the second time", () => {
    expect(checkRepository(process.cwd())).toEqual([]);
    expect(checkRepository(copy)).toEqual([]);
    expect(generateTemplates(copy)).toEqual([]);
  });

  it("fails for a stale template", () => {
    expect(withChange(".docker/.prod.env.example", (content) => `${content}NEW=\n`)).toContain(".prod.env.example is missing or stale");
  });

  it("needs no wiring for a runtime variable and reports every missing step for a build variable", () => {
    expect(withVariable()).toEqual([]);
    expect(withVariable(["build"])).toEqual([
      expect.stringContaining("Dockerfile: needs ARG SYNTHETIC="),
      expect.stringContaining("deploy.yml: does not pass the build argument SYNTHETIC"),
      expect.stringContaining("pr-docker-build.yml: does not pass the build argument SYNTHETIC"),
    ]);
  });

  it("keeps runtime variables out of the image", () => {
    expect(withChange("Dockerfile", (content) => `${content}\nARG STRIPE_SECRET_KEY=\n`)).toContain("STRIPE_SECRET_KEY is a runtime variable");
  });

  it("fails when a stack does not load its env file or names the wrong environment", () => {
    const stack = ".docker/docker-compose.main.yml";
    expect(withChange(stack, (content) => content.replace("- .prod.env", "- .dev.env"))).toContain('lacks "- .prod.env"');
    expect(withChange(stack, (content) => content.replace("APP_ENV: production", "APP_ENV: development"))).toContain('lacks "APP_ENV: production"');
    expect(withChange(".docker/preview/app.env.example", (content) => `${content}\nSMPT_HOST=\n`)).toContain("SMPT_HOST is not defined");
  });
});

describe("packaged validator", () => {
  let folder: string;
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), "ventry-env-check-"));
    execFileSync("npx", ["esbuild", "src/env/check-cli.ts", "--bundle", "--platform=node", "--format=esm", `--outfile=${join(folder, "env-check.mjs")}`], { stdio: "ignore" });
  }, 60_000);
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const run = (values: Record<string, string>, phase = "runtime") =>
    spawnSync(process.execPath, [join(folder, "env-check.mjs"), phase], { env: values as unknown as NodeJS.ProcessEnv, encoding: "utf8" });

  it("exits with 0 for a valid and 1 for an invalid configuration, without printing secrets", () => {
    expect(run(base).status).toBe(0);
    const sentinel = "SENTINEL-9b2e";
    const failed = run({ ...base, BETTER_AUTH_SECRET: sentinel, DATABASE_URL: sentinel, STRIPE_SECRET_KEY: sentinel });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toContain("DATABASE_URL must be a PostgreSQL or Prisma URL");
    expect(failed.stdout).toContain("STRIPE_WEBHOOK_SECRET is missing");
    expect(failed.stdout + failed.stderr).not.toContain(sentinel);
    expect(run(base, "nonsense").status).toBe(2);
  });
});

it("describes every variable with a full sentence", () => {
  for (const [name, definition] of entries) expect(definition.description, name).toMatch(/\.$/);
});
