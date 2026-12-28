import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bundleKey, clearStored, EVENTS_KEY, readMeta, writeStored } from "@/lib/companion/store";

const mocks = vi.hoisted(() => ({ pathname: "/profile", user: { id: "ada" } as { id: string } | null }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/auth/client", () => ({ useSession: () => ({ data: mocks.user && { user: mocks.user } }) }));
import SiteNavigation from "./SiteNavigation";

const open = ({ installed = true, pathname = "/profile", user = { id: "ada" } as { id: string } | null } = {}) => {
  Object.assign(mocks, { pathname, user });
  vi.stubGlobal("matchMedia", () => ({ matches: installed, addEventListener: () => undefined, removeEventListener: () => undefined }));
  render(<SiteNavigation />);
};
const nav = () => screen.queryByRole("navigation", { name: "Companion" });
const labels = () => within(nav() as HTMLElement).getAllByRole("link").map(link => link.textContent);

beforeEach(async () => {
  await clearStored();
  const { epoch } = await readMeta();
  const event = { id: 7, name: "Test Con", startDate: "2099-05-10T08:00:00Z", endDate: "2099-05-12T18:00:00Z", cancelled: false };
  await writeStored(epoch, "ada", EVENTS_KEY, { events: [event] });
  await writeStored(epoch, "ada", bundleKey(7), { event: { ...event, hasMap: true, community: null } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["/", "/profile", "/events/7", "/admin/events"])("stays in the installed app on %s", pathname => {
  open({ pathname });
  expect(within(nav() as HTMLElement).getByRole("link", { name: "Ticket" })).toHaveAttribute("href", "/companion#/ticket");
});
it("has the same tabs as the companion", async () => {
  open();
  await waitFor(() => expect(labels()).toEqual(["Home", "Ticket", "Schedule", "Map"]));
});
it("does not use the stored event of another account", async () => {
  open({ user: { id: "bob" } });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(labels()).toEqual(["Home", "Ticket", "Schedule"]);
});
it("is not in a browser tab, not twice in the companion and not without a sign-in", () => {
  for (const options of [{ installed: false }, { pathname: "/companion" }, { user: null }]) {
    open(options);
    expect(nav()).toBeNull();
    cleanup();
  }
});
