import { describe, expect, it } from "vitest";
import { PageThemeSchema } from "@/types/schemas/event/page";
import { siteColors } from "./EventSiteFrame";

describe("siteColors", () => {
  it("follows the app light/dark palette when the page keeps the default colors", () => {
    expect(siteColors(PageThemeSchema.parse({})).background).toBe("var(--mui-palette-background-default)");
  });

  it("keeps organizer colors", () => {
    const colors = siteColors(PageThemeSchema.parse({ background: "#1b1035", foreground: "#f4f0ff", accent: "#ffb84d" }));
    expect(colors).toEqual({ background: "#1b1035", foreground: "#f4f0ff", accent: "#ffb84d", onAccent: "#000000" });
  });
});
