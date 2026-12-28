import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pathname: "/", user: { id: "ada" } as { id: string } | null }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/auth/client", () => ({ useSession: () => ({ data: mocks.user && { user: mocks.user } }) }));
vi.mock("./InstallHint", () => ({ default: () => <p>hint</p> }));
import SiteInstallHint from "./SiteInstallHint";

const shown = (pathname: string, user: { id: string } | null = { id: "ada" }) => {
  cleanup();
  Object.assign(mocks, { pathname, user });
  render(<SiteInstallHint />);
  return screen.queryByText("hint") !== null;
};
afterEach(cleanup);

describe("SiteInstallHint", () => {
  it.each(["/", "/events", "/events/7", "/profile", "/tickets"])("shows the hint on %s", path => expect(shown(path)).toBe(true));
  it.each(["/login", "/events/7/register", "/payment/status", "/admin/events/7/check-in", "/companion", "/companion/install"])("stays away from %s", path => expect(shown(path)).toBe(false));
  it("stays away from visitors who are not signed in", () => expect(shown("/", null)).toBe(false));
});
