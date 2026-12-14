import { z } from "zod";
import { findHotelByRoomProductId, resolveStayFeeCents } from "@/lib/events/accommodation";
import type { SerializedProduct } from "@/types/event";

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

type StayProduct = { id: string; type: string; priceCents: number };
type StayEvent = { stayPolicy: unknown; name: string; startDate: Date; endDate: Date };

/**
 * Stay options come from the room actually booked, never from a client-sent accommodationId: pointing that at a
 * product without a fee made early arrival / late departure free. A flag the hotel does not offer is dropped.
 */
export function resolveStay(
  products: StayProduct[],
  wanted: { earlyArrival?: boolean; lateDeparture?: boolean },
  event: StayEvent,
  allProducts: SerializedProduct[],
) {
  const room = products.find(product => product.type === "ACCOMMODATION");
  const hotel = findHotelByRoomProductId(event.stayPolicy, room?.id, allProducts, event.name, event.startDate, event.endDate);
  const earlyArrival = Boolean(wanted.earlyArrival && hotel?.stayPolicy.earlyArrival.enabled);
  const lateDeparture = Boolean(wanted.lateDeparture && hotel?.stayPolicy.lateDeparture.enabled);
  const feeCents =
    (earlyArrival ? resolveStayFeeCents(hotel?.stayPolicy.earlyArrival, room?.priceCents ?? 0) : 0) +
    (lateDeparture ? resolveStayFeeCents(hotel?.stayPolicy.lateDeparture, room?.priceCents ?? 0) : 0);
  return { accommodationId: room?.id, earlyArrival, lateDeparture, feeCents };
}
