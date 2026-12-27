import { z } from "zod";

export const crewAssignmentSchema = z.object({
  accessLevel: z.enum(["READ", "WRITE"]).default("READ"),
});

export const crewEventAssignmentSchema = z.object({
  membershipId: z.string().min(1),
  departmentId: z.string().min(1).nullable().default(null),
  role: z.string().trim().max(80).nullable().default(null),
});

export const crewResourceSchema = z
  .object({
    id: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(100),
    url: z
      .string()
      .trim()
      .url()
      .max(2000)
      .refine(
        (value) => ["https:", "http:"].includes(new URL(value).protocol),
        "Use an http or https link",
      ),
  })
  .strict();

export const crewUpdateSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("department"),
      id: z.string().min(1).optional(),
      eventId: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(80),
      planning: z.string().trim().max(10000),
    })
    .strict(),
  z.object({ action: z.literal("deleteDepartment"), id: z.string().min(1) }).strict(),
  // ponytail: 100 shared links; use a resource table for larger hubs or per-link permissions.
  z
    .object({
      action: z.literal("resources"),
      updatedAt: z.iso.datetime(),
      resources: z
        .array(crewResourceSchema)
        .max(100)
        .refine(
          (links) => new Set(links.map((link) => link.id)).size === links.length,
          "Link IDs must be unique",
        ),
    })
    .strict(),
]);

export const crewEventUpdateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), ...crewEventAssignmentSchema.shape }).strict(),
  z.object({ action: z.literal("unassign"), membershipId: z.string().min(1) }).strict(),
]);

export type CrewAssignment = z.infer<typeof crewAssignmentSchema>;
export type CrewEventAssignment = z.infer<typeof crewEventAssignmentSchema>;
export type CrewResource = z.infer<typeof crewResourceSchema>;
export type CrewDepartment = { id: string; name: string; planning: string; eventId?: number | null };
