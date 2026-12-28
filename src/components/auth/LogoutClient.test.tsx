import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const order = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/auth/client", () => ({ signOut: async () => { order.push("sign out"); throw new Error("offline"); } }));
vi.mock("@/lib/companion/device", () => ({ forgetDevice: async () => { order.push("forget"); } }));
import LogoutClient from "./LogoutClient";

it("deletes the offline data before and after the sign-out, also when that fails", async () => {
  render(<LogoutClient />);
  await waitFor(() => expect(order).toEqual(["forget", "sign out", "forget"]));
});
