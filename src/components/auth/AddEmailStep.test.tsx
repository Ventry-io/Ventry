import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const changeEmail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ default: { changeEmail } }));
import AddEmailStep from "./AddEmailStep";

beforeEach(() => changeEmail.mockReset());

describe("AddEmailStep", () => {
  it("sends a confirmation link that returns to onboarding", async () => {
    changeEmail.mockResolvedValue({ data: { status: true }, error: null });
    render(<AddEmailStep returnTo="/complete-profile?callbackUrl=%2F" />);
    fireEvent.change(screen.getByLabelText(/E-Mail/), { target: { value: " Fox@Example.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Send confirmation link" }));
    expect(await screen.findByText("fox@example.com")).toBeInTheDocument();
    expect(changeEmail).toHaveBeenCalledWith({ newEmail: "fox@example.com", callbackURL: "/complete-profile?callbackUrl=%2F" });
  });

  it("rejects invalid addresses without calling the API", async () => {
    render(<AddEmailStep returnTo="/complete-profile" />);
    fireEvent.change(screen.getByLabelText(/E-Mail/), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Send confirmation link" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(changeEmail).not.toHaveBeenCalled();
  });
});
