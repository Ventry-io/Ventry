import { expect, it } from "vitest";
import { distanceMeters, formatDistance } from "./distance";

it("measures and formats distances", () => {
  const berlin = { lat: 52.52, lng: 13.405 };
  expect(distanceMeters(berlin, berlin)).toBe(0);
  expect(distanceMeters(berlin, { lat: 48.137, lng: 11.575 }) / 1000).toBeCloseTo(504, -1);
  expect(formatDistance(84.4)).toBe("84 m");
  expect(formatDistance(1234)).toBe("1.2 km");
});
