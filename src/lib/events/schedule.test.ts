import { describe, expect, it } from "vitest";
import { eventDays, scheduleEntries, shiftEnd, timeLabel } from "./schedule";

const item = (title: string, startTime: string, endTime?: string, extra = {}) => ({ id: title, title, startTime, endTime, ...extra });
const problems = (...args: Parameters<typeof scheduleEntries>) => Object.fromEntries(scheduleEntries(...args).map(entry => [entry.id, entry.problems]));

describe("scheduleEntries", () => {
  it("reports two sessions in the same room at the same time, but not back to back", () => {
    expect(problems([
      item("A", "2026-05-03T10:00", "2026-05-03T11:00", { locationId: "p" }),
      item("B", "2026-05-03T10:30", "2026-05-03T12:00", { locationId: "p" }),
      item("C", "2026-05-03T12:00", "2026-05-03T13:00", { locationId: "p" }),
      item("D", "2026-05-03T10:00", "2026-05-03T13:00"),
      item("E", "2026-05-03T10:00", "2026-05-03T13:00"),
    ], [{ id: "p", name: "Panel 1" }], [])).toEqual({ A: ["Same location and time as B."], B: ["Same location and time as A."], C: [], D: [], E: [] });
  });

  it("reports a missing end, a day outside of the event and a deleted place", () => {
    expect(problems([item("A", "2026-05-09T10:00", undefined, { locationId: "gone" })], [], ["2026-05-03"]).A)
      .toEqual(["Enter an end time.", "Outside of the event dates.", "Its location is no longer on the venue map."]);
  });

  it("sorts older times with a time zone by their clock time", () => {
    const entries = scheduleEntries([item("B", "2026-05-03T12:00", "2026-05-03T13:00"), item("A", "2026-05-03T11:00:00+02:00", "2026-05-03T12:00:00+02:00")], [], []);
    expect(entries.map(entry => timeLabel(entry))).toEqual(["11:00 AM to 12:00 PM", "12:00 PM to 1:00 PM"]);
  });
});

it("names the end day of a session over several days", () => {
  expect(timeLabel({ start: "2026-05-03T00:00", end: "2026-05-06T23:59", day: "2026-05-03" })).toBe("12:00 AM to Wed, May 6, 11:59 PM");
});

it("keeps the end when one of the times is incomplete", () => {
  expect(shiftEnd("", "2026-05-03T11:00", "2026-05-03T12:00")).toBe("2026-05-03T11:00");
});

it("lists the days of the event, but not for an unfinished or a very long range", () => {
  expect(eventDays(new Date(2026, 1, 28, 10), new Date(2026, 2, 1, 9))).toEqual(["2026-02-28", "2026-03-01"]);
  expect(eventDays(undefined, new Date())).toEqual([]);
  expect(eventDays(new Date(2026, 1, 28), new Date(2026, 1, 1))).toEqual([]);
  expect(eventDays(new Date(2026, 1, 1), new Date(2027, 1, 1))).toEqual([]);
});
