import { createHash } from "node:crypto";

/** Postgres stores JSON objects with its own key order, so the order must not count. */
const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, sorted(item)]))
  : value;

/** Identifies the content of a stored map. Equal content has the same revision. */
export const mapRevision = (value: unknown) => createHash("sha256").update(JSON.stringify(sorted(value)) ?? "").digest("base64url");
