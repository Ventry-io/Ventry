// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getUpdates: vi.fn(), handle: vi.fn() }));
vi.mock("./client", () => ({ telegram: { getUpdates: m.getUpdates } }));
vi.mock("./bots", () => ({ officialBot: () => ({ username: "Bot", token: "t" }) }));
vi.mock("./webhook", () => ({ handleUpdate: m.handle }));
import { TelegramError } from "./errors";
import { pollOfficialBot } from "./polling";

describe("pollOfficialBot", () => {
  it("handles updates, advances the offset and stops when a webhook is active", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const stop = vi.spyOn(console, "error").mockImplementation(() => {});
    m.handle.mockResolvedValue(undefined);
    m.getUpdates
      .mockResolvedValueOnce([{ update_id: 5, message: { text: "/start x" } }, { update_id: 6 }])
      .mockRejectedValueOnce(new TelegramError("invalid_request", "getUpdates", "Conflict: can't use getUpdates method while webhook is active", 409));
    await pollOfficialBot();
    expect(m.handle).toHaveBeenCalledTimes(2);
    expect(m.getUpdates.mock.calls.map(([, offset]) => offset)).toEqual([0, 7]);
    expect(stop).toHaveBeenCalledWith(expect.stringContaining("webhook"));
  });
});
