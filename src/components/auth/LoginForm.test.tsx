import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { push, signInEmail, linkSocial } = vi.hoisted(() => ({ push: vi.fn(), signInEmail: vi.fn(), linkSocial: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("ky", () => ({ default: { get: vi.fn(async () => ({ ok: false })) } }));
vi.mock("./Turnstile", () => ({ turnstileEnabled: false }));
vi.mock("./LastUsedIndicator", () => ({ default: () => null }));
vi.mock("./template", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/lib/auth/client", () => ({ default: { signIn: { email: signInEmail, passkey: vi.fn() }, linkSocial } }));

import LoginForm from "./LoginForm";

async function submit(ui: React.ReactElement) {
  render(ui);
  fireEvent.change(screen.getByLabelText(/E-Mail/), { target: { name: "email", value: "a@b.test" } });
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { name: "password", value: "secret-pass" } });
  fireEvent.submit(screen.getByLabelText(/E-Mail/).closest("form") as HTMLFormElement);
}

describe("LoginForm account linking", () => {
  beforeEach(() => vi.clearAllMocks());

  it("links the provider only after the password sign-in succeeded", async () => {
    signInEmail.mockResolvedValue({ error: null });
    linkSocial.mockResolvedValue({ error: null });
    await submit(<LoginForm callbackUrl="/events/6" linkProvider="google" />);
    await waitFor(() => expect(linkSocial).toHaveBeenCalledWith({ provider: "google", callbackURL: "/events/6" }));
    expect(signInEmail.mock.invocationCallOrder[0]).toBeLessThan(linkSocial.mock.invocationCallOrder[0]);
  });

  it("never links after a failed sign-in", async () => {
    signInEmail.mockResolvedValue({ error: { message: "Invalid email or password" } });
    await submit(<LoginForm linkProvider="github" />);
    await screen.findByText(/new email confirmation link/);
    expect(linkSocial).not.toHaveBeenCalled();
  });

  it("does not link on a normal sign-in", async () => {
    signInEmail.mockResolvedValue({ error: null });
    await submit(<LoginForm callbackUrl="/x" />);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/x"), { timeout: 2000 });
    expect(linkSocial).not.toHaveBeenCalled();
  });
});

describe("LoginForm stay signed in", () => {
  beforeEach(() => { vi.clearAllMocks(); signInEmail.mockResolvedValue({ error: null }); });
  const sent = () => waitFor(() => expect(signInEmail).toHaveBeenCalled()).then(() => signInEmail.mock.calls[0][0].rememberMe);

  it("keeps the session after the browser closes", async () => {
    await submit(<LoginForm />);
    expect(await sent()).toBe(true);
  });

  it("ends it with the browser when the visitor unticks the box", async () => {
    render(<LoginForm />);
    const box = screen.getByRole("checkbox", { name: "Stay signed in on this device" });
    fireEvent.click(box);
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    expect(await sent()).toBe(false);
  });
});
