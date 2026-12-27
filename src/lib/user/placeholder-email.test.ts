// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: send }) } }));
import { sendMail } from "@/lib/mail";
import { isPlaceholderEmail, placeholderEmail } from "./placeholder-email";

describe("placeholder email", () => {
  it("is recognised regardless of case and never matches real addresses", () => {
    expect(isPlaceholderEmail(placeholderEmail("1001"))).toBe(true);
    expect(isPlaceholderEmail("TG-1@TELEGRAM.INVALID")).toBe(true);
    expect(isPlaceholderEmail("fox@telegram.invalid.example.com")).toBe(false);
    expect(isPlaceholderEmail(null)).toBe(false);
  });

  it("is never handed to SMTP", async () => {
    expect(await sendMail(placeholderEmail("1001"), "Hi", "<p>Hi</p>")).toMatchObject({ success: false });
    expect(send).not.toHaveBeenCalled();
  });
});
