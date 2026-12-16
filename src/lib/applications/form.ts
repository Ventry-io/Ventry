import { z } from "zod";
import { AdminOrgPermission, ApplicationStatus } from "@/generated/prisma/enums";
import { CustomFieldSchema } from "@/types/schemas/event/base";

export const fieldTypes = ["text", "textarea", "number", "boolean", "select", "multi", "email", "url", "file"] as const;
const label = z.string().trim().min(1).max(160);
export const fieldId = z
  .string()
  .regex(/^[a-zA-Z0-9-]{1,64}$/)
  .refine((id) => !(id in Object.prototype));
const field = CustomFieldSchema.extend({
  id: fieldId,
  label,
  type: z.enum(fieldTypes),
  section: label.optional(),
  description: z.string().trim().max(2000).optional(),
  options: z.array(label).max(50).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  integer: z.boolean().optional(),
  when: z.strictObject({ field: label, value: z.union([label, z.literal(true)]) }).optional(),
  alternativesFor: label.optional(),
  profile: z.enum(["name", "email", "country"]).optional(),
});

export type Field = z.infer<typeof field>;
export type Answers = Record<string, string | boolean | number | string[]>;
export const maxFields = 64;

function fieldError(fields: Field[]) {
  const byId = new Map(fields.map((f) => [f.id, f]));
  if (byId.size !== fields.length) return "Duplicate field ID";
  if (fields.filter((f) => f.type === "file").length > 2) return "At most two image attachments allowed";
  for (const f of fields) {
    const source = f.alternativesFor ? byId.get(f.alternativesFor) : undefined;
    if (f.alternativesFor && (f.type !== "multi" || source?.type !== "multi" || source.alternativesFor || f.options))
      return `Choose a valid source of alternatives for ${f.label}`;
    const options = (source ?? f).options;
    if ((f.type === "select" || f.type === "multi") && (!options?.length || new Set(options).size !== options.length))
      return `Provide distinct choices for ${f.label}`;
    if (f.profile && (f.type === "email" ? f.profile !== "email" : f.type !== "text"))
      return `Invalid profile default for ${f.label}`;
    if (f.integer && f.type !== "number") return `Invalid integer rule for ${f.label}`;
    if (f.min !== undefined || f.max !== undefined) {
      if (f.type !== "number" && f.type !== "multi") return `Invalid bounds for ${f.label}`;
      const min = f.min ?? (f.type === "multi" ? 0 : -Infinity),
        max = f.max ?? (f.type === "multi" ? (options?.length ?? 0) : Infinity);
      if (
        min > max ||
        (f.type === "multi" && (min < 0 || max < 1 || max > (options?.length ?? 0))) ||
        ((f.integer || f.type === "multi") && [f.min, f.max].some((n) => n !== undefined && !Number.isSafeInteger(n)))
      )
        return `Invalid minimum or maximum for ${f.label}`;
    }
    if (f.when) {
      const parent = byId.get(f.when.field);
      if (
        !(parent?.type === "boolean" && f.when.value === true) &&
        !(
          (parent?.type === "select" || parent?.type === "multi") &&
          typeof f.when.value === "string" &&
          parent.options?.includes(f.when.value)
        )
      )
        return `Invalid visibility condition for ${f.label}`;
      const seen = new Set([f.id]);
      let next: Field | undefined = parent;
      while (next) {
        if (seen.has(next.id)) return `Circular condition for ${f.label}`;
        seen.add(next.id);
        next = next.when ? byId.get(next.when.field) : undefined;
      }
    }
  }
}

export function visible(f: Field, fields: Field[], answers: Answers): boolean {
  if (f.alternativesFor) {
    const source = fields.find((p) => p.id === f.alternativesFor);
    if (!source || !visible(source, fields, answers)) return false;
  }
  if (!f.when) return true;
  const parent = fields.find((p) => p.id === f.when?.field);
  const value = answers[f.when.field];
  return (
    !!parent &&
    visible(parent, fields, answers) &&
    (Array.isArray(value) ? value.includes(String(f.when.value)) : value === f.when.value)
  );
}

export function choices(f: Field, fields: Field[], answers: Answers) {
  if (!f.alternativesFor) return f.options ?? [];
  const requested = answers[f.alternativesFor];
  return (
    fields
      .find((p) => p.id === f.alternativesFor)
      ?.options?.filter((o) => !Array.isArray(requested) || !requested.includes(o)) ?? []
  );
}

export const configSchema = z
  .strictObject({
    title: label,
    description: z.string().max(3000),
    published: z.boolean(),
    opens: z.iso.datetime().nullable(),
    closes: z.iso.datetime().nullable(),
    maximum: z.int().positive().max(1000000).nullable(),
    withdraw: z.boolean(),
    permission: z.preprocess(
      // Older forms store a single permission.
      (value) => (typeof value === "string" ? [value] : value),
      z
        .array(z.enum(AdminOrgPermission))
        .min(1, "Select at least one organization permission")
        .max(Object.keys(AdminOrgPermission).length)
        .refine((values) => new Set(values).size === values.length, "Duplicate organization permission"),
    ),
    permissionMode: z.enum(["ALL", "ANY"]).default("ALL"),
    notify: z.array(z.enum(ApplicationStatus)).max(8),
    action: z.enum(["NONE", "PROGRAM_PROPOSAL"]),
    fields: z
      .array(field)
      .min(1)
      .max(maxFields)
      .superRefine((fields, ctx) => {
        const message = fieldError(fields);
        if (message) ctx.addIssue({ code: "custom", message });
      }),
  })
  .refine(
    (c) => !c.opens || !c.closes || Date.parse(c.opens) < Date.parse(c.closes),
    "Closing time must follow opening time",
  );

export type Config = z.infer<typeof configSchema>;
export type Status = keyof typeof ApplicationStatus;
export const decisions: Record<Status, Status[]> = {
  DRAFT: [],
  SUBMITTED: ["UNDER_REVIEW"],
  UNDER_REVIEW: ["NEEDS_CHANGES", "APPROVED", "WAITLISTED", "REJECTED"],
  WAITLISTED: ["UNDER_REVIEW", "APPROVED", "REJECTED"],
  NEEDS_CHANGES: [],
  APPROVED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

export function canWithdraw(status: Status) {
  return ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "NEEDS_CHANGES", "WAITLISTED"].includes(status);
}

export function isOpen(c: Config, now = Date.now()) {
  return c.published && (!c.opens || Date.parse(c.opens) <= now) && (!c.closes || now < Date.parse(c.closes));
}

// Keep user content as plain text. React handles escaping for its output context.
export function isPlainText(value: string, multiline = false) {
  return !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(multiline ? value.replace(/[\r\n\t]/g, "") : value);
}

function validUrl(value: string) {
  if (
    value.length > 2048 ||
    !/^https?:\/\//i.test(value) ||
    /[\s\\]/u.test(value) ||
    !z.httpUrl().safeParse(value).success
  )
    return false;
  const url = new URL(value);
  return !url.username && !url.password;
}

export function isImageData(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 700000 &&
    /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

export function validateAnswers(fields: Field[], answers: Answers, submit: boolean) {
  if (Object.keys(answers).some((key) => !fields.some((f) => f.id === key))) return "Unknown field";
  for (const f of fields) {
    const value = answers[f.id];
    if (!visible(f, fields, answers)) {
      if (value !== undefined) return `Unexpected answer for ${f.label}`;
      continue;
    }
    if (value === undefined || (typeof value === "string" && !value.trim())) {
      if (submit && f.required) return `${f.label} is required`;
      if (value !== undefined) return `Empty answer for ${f.label}`;
      continue;
    }
    let valid: boolean;
    if (f.type === "number")
      valid =
        typeof value === "number" &&
        Number.isFinite(value) &&
        (!f.integer || Number.isSafeInteger(value)) &&
        value >= (f.min ?? -Infinity) &&
        value <= (f.max ?? Infinity);
    else if (f.type === "multi") {
      const options = choices(f, fields, answers);
      valid =
        Array.isArray(value) &&
        new Set(value).size === value.length &&
        value.every((v) => options.includes(v) && isPlainText(v)) &&
        value.length <= (f.max ?? options.length) &&
        (!submit || value.length >= Math.max(f.min ?? 0, f.required ? 1 : 0));
    } else if (f.type === "boolean") valid = typeof value === "boolean" && (!submit || !f.required || value);
    else if (typeof value !== "string") valid = false;
    else if (f.type === "file") valid = isImageData(value);
    else if (!isPlainText(value, f.type === "textarea")) valid = false;
    else if (f.type === "email") valid = value.length <= 254 && z.email().safeParse(value).success;
    else if (f.type === "url") valid = validUrl(value);
    else if (f.type === "select") valid = !!f.options?.includes(value);
    else valid = value.length <= (f.type === "textarea" ? 10000 : 500);
    if (!valid) return `Invalid answer for ${f.label}`;
  }
}
