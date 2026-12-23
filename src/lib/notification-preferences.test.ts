import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/prisma", () => ({ prisma: {} }));

import { type Channel, allowedChannels, eventIdFromLink } from "./notification-preferences";

const ALL: Channel[] = ["IN_APP", "TELEGRAM", "EMAIL"];
const on = { notifyEmail: true, notifyTelegram: true, notifyInApp: true };
const off = { notifyEmail: false, notifyTelegram: false, notifyInApp: false };

describe("allowedChannels", () => {
  it("keeps requested channels the user enabled", () => {
    expect(allowedChannels(ALL, { ...on, notifyEmail: false }, { marketing: false, muted: false })).toEqual(["IN_APP", "TELEGRAM"]);
    expect(allowedChannels(["EMAIL"], on, { marketing: true, muted: false })).toEqual(["EMAIL"]);
  });

  it("stops optional messages on a muted event, opt-out or all channels off", () => {
    expect(allowedChannels(ALL, on, { marketing: true, muted: true })).toEqual([]);
    expect(allowedChannels(ALL, on, { marketing: true, muted: false, marketingOptOut: true })).toEqual([]);
    expect(allowedChannels(ALL, off, { marketing: true, muted: false })).toEqual([]);
  });

  it("delivers operational notices of a muted event in-app only", () => {
    expect(allowedChannels(ALL, on, { marketing: false, muted: true })).toEqual(["IN_APP"]);
    expect(allowedChannels(["EMAIL", "TELEGRAM"], on, { marketing: false, muted: true })).toEqual(["IN_APP"]);
  });

  it("never loses an operational notice: falls back to in-app when every channel is off", () => {
    expect(allowedChannels(ALL, off, { marketing: false, muted: false })).toEqual(["IN_APP"]);
    expect(allowedChannels(["EMAIL"], { ...on, notifyEmail: false }, { marketing: false, muted: false })).toEqual(["IN_APP"]);
  });
});

describe("eventIdFromLink", () => {
  it("reads event links only", () => {
    expect(eventIdFromLink("/events/12/room")).toBe(12);
    expect(eventIdFromLink("/community/3")).toBeNull();
    expect(eventIdFromLink(undefined)).toBeNull();
  });
});
