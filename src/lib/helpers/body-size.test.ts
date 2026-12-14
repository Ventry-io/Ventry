import { expect, it } from "vitest";
import { uploadTooLarge } from "./body-size";

it("rejects missing, chunked or oversized upload bodies before buffering", () => {
  expect(uploadTooLarge(new Headers(), 1000)).toBe(true);
  expect(uploadTooLarge(new Headers({ "content-length": "abc" }), 1000)).toBe(true);
  expect(uploadTooLarge(new Headers({ "content-length": String(10 * 1024 * 1024) }), 1000)).toBe(true);
  expect(uploadTooLarge(new Headers({ "content-length": "2000" }), 1000)).toBe(false);
});
