import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Definition, definitions, entries } from "./definitions";
import { TEMPLATES, renderTemplate } from "./templates";

const BUILD_WORKFLOWS = [".github/workflows/deploy.yml", ".github/workflows/pr-docker-build.yml"];
/** Lines that every deployed Compose file needs, so that the app gets its env file and knows its environment. */
const COMPOSE_FILES = {
  ".docker/docker-compose.dev.yml": ["- .dev.env", "APP_ENV: development"],
  ".docker/docker-compose.main.yml": ["- .prod.env", "APP_ENV: production"],
  ".docker/venuva/docker-compose.dev.yml": ["- .dev.env", "APP_ENV: development"],
  ".docker/venuva/docker-compose.main.yml": ["- .prod.env", "APP_ENV: production"],
  ".docker/preview/docker-compose.preview.yml": ["- ${PREVIEW_ROOT:?}/app.env", "APP_ENV: staging"],
};
/** Written by hand, because previews share one short env file. */
const PREVIEW_TEMPLATE = ".docker/preview/app.env.example";

/** Writes the templates and returns the paths that changed. */
export function generateTemplates(root: string): string[] {
  return TEMPLATES.filter((template) => {
    const path = join(root, template.path);
    const content = renderTemplate(template);
    if (existsSync(path) && readFileSync(path, "utf8") === content) return false;
    writeFileSync(path, content);
    return true;
  }).map(({ path }) => path);
}

/** Read-only. Compares the templates and the files that pass variables on with the definitions. Needs no secrets. */
export function checkRepository(root: string, list: readonly (readonly [string, Definition])[] = entries): string[] {
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "");
  const lines = (path: string) => read(path).split("\n").map((line) => line.trim());
  const problems: string[] = [];

  for (const template of TEMPLATES) {
    if (read(template.path) !== renderTemplate(template)) problems.push(`${template.path} is missing or stale. Run npm run env:generate.`);
  }

  const dockerfile = lines("Dockerfile");
  for (const [name, { phases = ["runtime"] }] of list) {
    const isArgument = dockerfile.some((line) => line.startsWith(`ARG ${name}=`));
    if (!phases.includes("build")) {
      // Build arguments stay readable in the image.
      if (isArgument) problems.push(`Dockerfile: ${name} is a runtime variable and must not be a build argument.`);
      continue;
    }
    if (!isArgument || !dockerfile.includes(`ENV ${name}=$${name}`)) problems.push(`Dockerfile: needs ARG ${name}= and ENV ${name}=$${name}.`);
    for (const path of BUILD_WORKFLOWS) {
      if (!lines(path).some((line) => line.startsWith(`${name}=`))) problems.push(`${path}: does not pass the build argument ${name}.`);
    }
  }

  for (const [path, required] of Object.entries(COMPOSE_FILES)) {
    for (const line of required) if (!lines(path).includes(line)) problems.push(`${path}: lacks "${line}".`);
  }
  for (const [, name] of read(PREVIEW_TEMPLATE).matchAll(/^([A-Z][A-Z0-9_]*)=/gm)) {
    if (!Object.hasOwn(definitions, name)) problems.push(`${PREVIEW_TEMPLATE}: ${name} is not defined in src/env/definitions.ts.`);
  }
  return problems;
}
