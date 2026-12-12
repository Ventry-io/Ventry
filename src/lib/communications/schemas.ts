import { z } from "zod";
import { audienceFilterSchema } from "./audience";
import { validateTemplate } from "./template";

const templated = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .superRefine((text, ctx) => {
      for (const message of validateTemplate(text)) ctx.addIssue({ code: "custom", message });
    });

export const messageSchema = z.object({
  category: z.enum(["TRANSACTIONAL", "MARKETING"]),
  channels: z.array(z.enum(["EMAIL", "IN_APP", "TELEGRAM"])).min(1).transform((c) => [...new Set(c)]),
  subject: templated(200),
  body: templated(10_000),
  filter: audienceFilterSchema,
});

export const campaignSchema = messageSchema.extend({
  scheduledAt: z.coerce.date().optional(),
  /** The audience size the sender saw; must still match, and the send must be explicitly confirmed. */
  confirmedAudienceSize: z.number().int().min(0),
  confirm: z.literal(true),
});

export const previewSchema = z.object({
  category: messageSchema.shape.category,
  filter: audienceFilterSchema,
  subject: z.string().max(200).default(""),
  body: z.string().max(10_000).default(""),
});

export const templateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  subject: templated(200),
  body: templated(10_000),
});
