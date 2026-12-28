import { checkRepository, generateTemplates } from "./repository";

/** `generate` writes the env templates. `check` is read-only and fails when they or the variable mappings are out of date. */
const root = process.cwd();
if (process.argv[2] === "generate") {
  const changed = generateTemplates(root);
  console.log(changed.length ? `Updated ${changed.join(", ")}` : "Templates are up to date.");
} else if (process.argv[2] === "check") {
  const problems = checkRepository(root);
  console.log(problems.length ? ["Environment definitions and repository differ:", ...problems.map((problem) => `  ${problem}`)].join("\n")
    : "Environment templates and mappings are up to date.");
  process.exitCode = problems.length ? 1 : 0;
} else {
  console.log("Usage: templates-cli <generate|check>");
  process.exitCode = 2;
}
