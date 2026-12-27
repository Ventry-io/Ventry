import { expect, it } from "vitest";
import { compassHeading, formatDuration, formatGuidance } from "./navigation";

it("formats walking time and guidance distances", () => {
  expect(formatDuration(10)).toBe("1 min");
  expect(formatDuration(3900)).toBe("1 h 5 min");
  expect(formatGuidance(3)).toBe("10 m");
  expect(formatGuidance(47)).toBe("50 m");
  expect(formatGuidance(1500)).toBe("1.5 km");
});

it("reads the compass flat, upright and in landscape", () => {
  expect(compassHeading(270, 0, 0, 0)).toBeCloseTo(90);
  expect(compassHeading(270, 90, 0, 0)).toBeCloseTo(90);
  expect(compassHeading(270, 45, 0, 0)).toBeCloseTo(90);
  // Turned counter-clockwise: the device's top points west, the top of the screen north.
  expect(compassHeading(90, 0, 0, 90)).toBeCloseTo(0);
});
