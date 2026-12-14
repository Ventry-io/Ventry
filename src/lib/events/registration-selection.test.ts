import { describe, expect, it } from "vitest";
import { registrationPreferencesSchema, selectionError } from "./registration-selection";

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
});
