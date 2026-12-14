import type { Payment, Registration, RegistrationStatus } from "@/generated/prisma";

export type CheckInEligibilityInput = Pick<Registration, "status" | "expiresAt" | "checkedInAt" | "stayFeeCents"> & {
  payments: Array<Pick<Payment, "paymentStatus">>;
  registrationItems: Array<{ priceAtBookingCents: number }>;
  scanOnce: boolean;
  requireApproval: boolean;
};

export type CheckInEligibility = {
  eligible: boolean;
  reason: string | null;
};

const no = (reason: string): CheckInEligibility => ({ eligible: false, reason });

/**
 * Allowlist, not blocklist (#181, #188): a ticket is valid only when the registration is confirmed or
 * provably owes nothing. Old FAILED payments (cancel + re-register) are ignored; open PENDING ones block.
 * Shared by the scanner, the offline snapshot and the attendee QR so all three agree.
 */
export function getCheckInEligibility(input: CheckInEligibilityInput): CheckInEligibility {
  if (input.scanOnce && input.checkedInAt) return no("Ticket was already checked in");
  if (input.payments.some(payment => payment.paymentStatus === "PENDING")) return no("Payment is not complete");

  switch (input.status) {
    case "CONFIRMED":
      // Paid and then fully refunded (Stripe charge.refunded): the money went back, so the ticket goes too.
      if (input.payments.some(payment => payment.paymentStatus === "REFUNDED") && !input.payments.some(payment => payment.paymentStatus === "COMPLETED")) {
        return no("Payment was refunded");
      }
      return { eligible: true, reason: null };
    case "APPROVED":
    case "PENDING": {
      if (input.status === "PENDING" && input.requireApproval) return no("Registration is awaiting approval");
      if (input.expiresAt && input.expiresAt < new Date()) return no("Registration is expired");
      // Free registration (nothing booked has a price, no stay fees): valid once approved or when no approval is needed.
      // No payment row alone is not enough: paid bookings get theirs only at approval.
      if (input.payments.length === 0) {
        return input.stayFeeCents === 0 && input.registrationItems.every(item => item.priceAtBookingCents === 0)
          ? { eligible: true, reason: null }
          : no("Payment is not complete");
      }
      return input.payments.some(payment => payment.paymentStatus === "COMPLETED")
        ? { eligible: true, reason: null }
        : no("Payment is not complete");
    }
    case "CANCELLED":
      return no("Registration is cancelled");
    case "WAITLISTED":
      return no("Registration is waitlisted");
    default:
      return no("Registration is not confirmed");
  }
}

export function isRegistrationStatus(value: string): value is RegistrationStatus {
  return ["PENDING", "CONFIRMED", "CANCELLED", "APPROVED", "WAITLISTED"].includes(value);
}

export function estimateOperationBatchBytes(operations: unknown[]) {
  return new TextEncoder().encode(JSON.stringify({ operations })).length;
}

type CheckInProduct = {
  id: string;
  name: string;
  type: "TICKET" | "ACCOMMODATION" | "ADDON";
};

type CheckInRegistrationItem = {
  product: CheckInProduct;
};

function extractPreferenceProductIds(preferences: unknown) {
  if (!preferences || typeof preferences !== "object") {
    return [];
  }

  const source = preferences as {
    productId?: unknown;
    productIds?: unknown;
    accommodationId?: unknown;
  };
  const ids = [
    typeof source.productId === "string" ? source.productId : null,
    typeof source.accommodationId === "string" ? source.accommodationId : null,
    ...(Array.isArray(source.productIds)
      ? source.productIds.filter((id): id is string => typeof id === "string")
      : []),
  ];

  return Array.from(new Set(ids.filter((id): id is string => Boolean(id))));
}

export function resolveCheckInProducts(
  registrationItems: CheckInRegistrationItem[],
  preferences: unknown,
  eventProducts: CheckInProduct[],
) {
  const productsById = new Map(eventProducts.map(product => [product.id, product]));
  const products = [...registrationItems.map(item => item.product)];

  for (const productId of extractPreferenceProductIds(preferences)) {
    const product = productsById.get(productId);
    if (product && !products.some(existing => existing.id === product.id)) {
      products.push(product);
    }
  }

  return products;
}

export function resolveTicketTier(
  registrationItems: CheckInRegistrationItem[],
  preferences: unknown,
  eventProducts: CheckInProduct[],
) {
  return resolveCheckInProducts(registrationItems, preferences, eventProducts).find(product => product.type === "TICKET") || null;
}
