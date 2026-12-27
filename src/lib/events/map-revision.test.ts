// @vitest-environment node
import { expect, it } from "vitest";
import { mapRevision } from "./map-revision";

it("ignores the key order, but no change of content or list order", () => {
  const revision = mapRevision({ a: 1, b: [{ x: 0.5, y: 1 }, { x: 2, y: 3 }] });
  expect(mapRevision({ b: [{ y: 1, x: 0.5 }, { y: 3, x: 2 }], a: 1 })).toBe(revision);
  expect(mapRevision({ a: 1, b: [{ x: 2, y: 3 }, { x: 0.5, y: 1 }] })).not.toBe(revision);
  expect(mapRevision({ a: 1, b: [{ x: 0.5, y: 1 }] })).not.toBe(revision);
});
