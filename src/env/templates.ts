import { type Definition, type Section, SECTIONS, type TemplateEnv, entries } from "./definitions";

const deployedHeader = (file: string, compose: string, venuvaHost: string) => [
  `# Copy to ${file} next to ${compose}. Keep permissions at 600.`,
  `# For Venuva use ${venuvaHost} throughout and the separate database in docs/SELF_HOSTED_POSTGRES.md.`,
];

export const TEMPLATES: { path: string; env: TemplateEnv; header: string[]; fixed: string[] }[] = [
  {
    path: ".env.example", env: "local", fixed: [],
    header: [
      "# Copy to .env for npm run dev. Next.js sets NODE_ENV and the dev script sets the port.",
      "# Use the local PostgreSQL and Redis containers from npm run dev:db.",
    ],
  },
  {
    path: ".docker/.dev.env.example", env: "development", fixed: ["NODE_ENV=production", "PORT=3000"],
    header: deployedHeader(".dev.env", "docker-compose.dev.yml", "dev.venuva.dog"),
  },
  {
    path: ".docker/.prod.env.example", env: "production", fixed: ["NODE_ENV=production", "PORT=3000"],
    header: deployedHeader(".prod.env", "docker-compose.main.yml", "venuva.dog"),
  },
];

function lines(name: string, definition: Definition, env: TemplateEnv) {
  const requirement = definition.requiredIn?.includes(env) ? "Required."
    : definition.requiredWhen?.text ?? (definition.default === undefined ? "Optional." : `Defaults to ${definition.default}.`);
  const { example } = definition;
  const value = (typeof example === "object" ? example[env] : example) ?? definition.default ?? "";
  return [`# ${definition.description} ${requirement}`, `${definition.commented ? "# " : ""}${name}=${value}`];
}

/** Same definitions in, same text out: no dates, no environment, no file system. */
export function renderTemplate({ env, header, fixed }: (typeof TEMPLATES)[number]): string {
  const sections = (Object.keys(SECTIONS) as Section[]).flatMap((section) => {
    const variables = entries.filter(([, definition]) =>
      definition.section === section && (definition.environments?.includes(env) ?? true));
    if (!variables.length) return [];
    return [["", `# --- ${SECTIONS[section]}`, ...variables.flatMap(([name, definition]) => lines(name, definition, env))]];
  });
  return `${[
    ...header,
    "# Generated from src/env/definitions.ts by npm run env:generate. Do not edit this template by hand.",
    ...fixed,
    ...sections.flat(),
  ].join("\n")}\n`;
}
