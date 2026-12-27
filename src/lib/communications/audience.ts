import { z } from "zod";
import type { Prisma } from "@/generated/prisma";

const REGISTRATION_STATUSES = ["PENDING", "CONFIRMED", "CANCELLED", "APPROVED", "WAITLISTED"] as const;

export const audienceFilterSchema = z.object({
  statuses: z.array(z.enum(REGISTRATION_STATUSES)).default(["CONFIRMED", "APPROVED"]),
  /** Registrations holding at least one of these products. */
  productIds: z.array(z.string().min(1)).max(100).default([]),
  /** Registrations with a pending (unpaid) payment. */
  pendingPayment: z.boolean().default(false),
  /** Registrations that booked an accommodation product. */
  hasAccommodation: z.boolean().default(false),
  /** Registrations without an assigned room. Implies an accommodation booking. */
  withoutRoomAssignment: z.boolean().default(false),
});

export type AudienceFilter = z.infer<typeof audienceFilterSchema>;
export type AudienceCategory = "TRANSACTIONAL" | "MARKETING";

/** Event id is always part of the where clause, so a filter can never reach another tenant's attendees. */
export function buildAudienceWhere(
  eventId: number,
  filter: AudienceFilter,
  category: AudienceCategory,
): Prisma.RegistrationWhereInput {
  const and: Prisma.RegistrationWhereInput[] = [];
  if (filter.productIds.length) and.push({ registrationItems: { some: { productId: { in: filter.productIds } } } });
  if (filter.hasAccommodation || filter.withoutRoomAssignment) {
    and.push({ registrationItems: { some: { product: { type: "ACCOMMODATION" } } } });
  }
  if (filter.withoutRoomAssignment) {
    and.push({ OR: [{ roomGroupMember: null }, { roomGroupMember: { group: { assignment: null } } }] });
  }
  if (filter.pendingPayment) and.push({ payments: { some: { paymentStatus: "PENDING" } } });

  return {
    eventId,
    status: { in: filter.statuses },
    ...(category === "MARKETING" ? { marketingOptOut: false } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

/** Preview shows only what staff need to sanity-check the audience: first name and ticket number, no contact data. */
export function maskRecipient(name: string | null, ticketId: number) {
  return { name: name?.trim().split(/\s+/)[0] || "Attendee", ticketId };
}
