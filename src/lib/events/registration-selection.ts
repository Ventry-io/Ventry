import { z } from "zod";

/** Attendee-writable preference fields. Unknown keys are dropped; productId/productIds are set by the server (#197). */
export const registrationPreferencesSchema = z.object({
  productId: z.string().max(64).optional(),
  accommodationId: z.string().max(64).optional(),
  needsHotel: z.boolean().optional(),
  earlyArrival: z.boolean().optional(),
  lateDeparture: z.boolean().optional(),
  showOnAttendees: z.boolean().optional(),
  customFieldsData: z.record(z.string().max(100), z.union([z.string().max(2000), z.number(), z.boolean()]))
    .refine(value => Object.keys(value).length <= 50, "Too many custom fields")
    .optional(),
});

export type RegistrationPreferences = z.infer<typeof registrationPreferencesSchema> & { productIds?: string[] };

/** Product rules shared by POST /attend and PATCH /update so neither path can skip them. */
export function selectionError(products: Array<{ type: string }>, event: { requiresHotel: boolean }): string | null {
  const count = (type: string) => products.filter(product => product.type === type).length;
  if (count("TICKET") !== 1) return "Exactly one ticket must be selected";
  if (count("ACCOMMODATION") > 1) return "Only one accommodation can be selected";
  if (event.requiresHotel && count("ACCOMMODATION") === 0) return "This event requires a hotel booking";
  return null;
}
