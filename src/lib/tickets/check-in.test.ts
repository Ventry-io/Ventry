import { describe, expect, it } from "vitest";
import { getCheckInEligibility, type CheckInEligibilityInput } from "./check-in";

const base: CheckInEligibilityInput = { status: "CONFIRMED", expiresAt: null, checkedInAt: null, stayFeeCents: 0, payments: [], registrationItems: [{ priceAtBookingCents: 0 }], scanOnce: false, requireApproval: false };
const eligible = (overrides: Partial<CheckInEligibilityInput>) => getCheckInEligibility({ ...base, ...overrides }).eligible;

describe("getCheckInEligibility", () => {
  it("rejects an unapproved, unpaid registration on an approval event (#181)", () => {
    expect(eligible({ status: "PENDING", requireApproval: true })).toBe(false);
  });

  it("accepts a paid attendee who once cancelled and has an old FAILED payment (#188)", () => {
    expect(eligible({ payments: [{ paymentStatus: "FAILED" }, { paymentStatus: "COMPLETED" }] })).toBe(true);
  });

  it("rejects a confirmed registration whose only payment was refunded", () => {
    expect(eligible({ payments: [{ paymentStatus: "REFUNDED" }] })).toBe(false);
    expect(eligible({ payments: [{ paymentStatus: "REFUNDED" }, { paymentStatus: "COMPLETED" }] })).toBe(true);
  });

  it("rejects open payments, cancelled, waitlisted and expired registrations", () => {
    expect(eligible({ payments: [{ paymentStatus: "PENDING" }] })).toBe(false);
    expect(eligible({ status: "CANCELLED" })).toBe(false);
    expect(eligible({ status: "WAITLISTED" })).toBe(false);
    expect(eligible({ status: "PENDING", expiresAt: new Date(Date.now() - 1000) })).toBe(false);
  });

  it("rejects a PENDING registration whose payments all failed", () => {
    expect(eligible({ status: "PENDING", payments: [{ paymentStatus: "FAILED" }] })).toBe(false);
  });

  it("accepts free registrations once approval is not or no longer needed", () => {
    expect(eligible({ status: "PENDING" })).toBe(true);
    expect(eligible({ status: "APPROVED", requireApproval: true })).toBe(true);
  });

  it("rejects a priced booking without any payment row (approval switched off later)", () => {
    expect(eligible({ status: "PENDING", registrationItems: [{ priceAtBookingCents: 5000 }] })).toBe(false);
    // Free room, but early-arrival fee owed.
    expect(eligible({ status: "PENDING", stayFeeCents: 3000 })).toBe(false);
  });

  it("enforces scanOnce", () => {
    expect(eligible({ scanOnce: true, checkedInAt: new Date() })).toBe(false);
  });
});
