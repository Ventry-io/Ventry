import { describe, expect, it } from "vitest";
import { registrationPreferencesSchema, resolveStay, selectionError } from "./registration-selection";

describe("registration selection (#197)", () => {
  const ticket = { type: "TICKET" }, room = { type: "ACCOMMODATION" }, addon = { type: "ADDON" };

  it("requires exactly one ticket and at most one room", () => {
    expect(selectionError([addon], { requiresHotel: false })).toMatch(/one ticket/);
    expect(selectionError([ticket, ticket], { requiresHotel: false })).toMatch(/one ticket/);
    expect(selectionError([ticket, room, room], { requiresHotel: false })).toMatch(/one accommodation/);
    expect(selectionError([ticket, addon], { requiresHotel: false })).toBeNull();
  });

  it("enforces requiresHotel", () => {
    expect(selectionError([ticket], { requiresHotel: true })).toMatch(/hotel/);
    expect(selectionError([ticket, room], { requiresHotel: true })).toBeNull();
  });

  it("drops unknown preference fields", () => {
    expect(registrationPreferencesSchema.parse({ earlyArrival: true, isVip: true, price: 0 })).toEqual({ earlyArrival: true });
  });

  it("derives stay fees from the booked room, not a client-sent accommodationId", () => {
    const event = {
      name: "Con", startDate: new Date("2027-05-01"), endDate: new Date("2027-05-02"),
      stayPolicy: { version: 2, mainLocationIsAccommodation: false, allowOverflowHotels: false, samePolicyAcrossHotels: false, hotels: [{
        id: "h", name: "Hotel", isPrimary: true, roomTypeProductIds: ["room"],
        stayPolicy: {
          main: { checkIn: "2027-05-01", checkOut: "2027-05-02" },
          earlyArrival: { enabled: true, from: "2027-04-30", pricingMode: "CUSTOM", feePerNight: 25 },
          lateDeparture: { enabled: false, pricingMode: "AUTO" },
        },
      }] },
    };
    const all = [{ id: "t", name: "T", priceCents: 1000, description: null, type: "TICKET", capacity: null, soldCount: 0 }, { id: "room", name: "R", priceCents: 10000, description: null, type: "ACCOMMODATION", capacity: null, soldCount: 0 }] as never;
    const want = { earlyArrival: true, lateDeparture: true };
    expect(resolveStay([{ id: "t", type: "TICKET", priceCents: 1000 }, { id: "room", type: "ACCOMMODATION", priceCents: 10000 }], want, event, all))
      .toEqual({ accommodationId: "room", earlyArrival: true, lateDeparture: false, feeCents: 2500 });
    // No room booked: flags are dropped instead of stored for free.
    expect(resolveStay([{ id: "t", type: "TICKET", priceCents: 1000 }], want, event, all))
      .toEqual({ accommodationId: undefined, earlyArrival: false, lateDeparture: false, feeCents: 0 });
  });
});
