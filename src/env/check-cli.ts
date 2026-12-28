import { formatReport, validateEnv } from "./validate";

/**
 * Validates process.env and exits. The Docker image contains this file as env-check.mjs. It never starts the app,
 * touches the database or calls a service. The report goes to stdout and names variables without their values.
 */
const phase = process.argv[2];
if (phase !== "build" && phase !== "runtime") {
  console.log("Usage: env-check <build|runtime>");
  process.exitCode = 2;
} else {
  const report = validateEnv(phase);
  console.log(formatReport(report));
  process.exitCode = report.issues.length ? 1 : 0;
}
