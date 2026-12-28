import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { social } = vi.hoisted(() => ({ social: vi.fn(async () => ({ error: null })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/script", async () => {
  const { useEffect } = await import("react");
  return {
    default: function FakeScript({ onReady }: { onReady: () => void }) {
      // biome-ignore lint/correctness/useExhaustiveDependencies: next/script calls onReady once per mount
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => onReady(), []);
      return null;
    },
  };
});
vi.mock("ky", () => ({ default: { get: vi.fn(async () => ({ ok: false })) } }));
vi.mock("./LastUsedIndicator", () => ({ default: () => null }));
vi.mock("@/lib/auth/client", () => ({ default: { signIn: { email: vi.fn(), passkey: vi.fn(), social } } }));

import LoginPageClient from "./LoginPageClient";
import RegisterWizard from "./RegisterWizard";

type WidgetOptions = { sitekey: string; action: string; callback: (token: string) => void };
const renderWidget = vi.fn((_element: HTMLElement, _options: WidgetOptions) => "widget-1");

describe.each([
  ["login", (siteKey: string | null) => <LoginPageClient turnstileSiteKey={siteKey} />],
  ["registration", (siteKey: string | null) => <RegisterWizard turnstileSiteKey={siteKey} />],
])("Turnstile on %s", (_page, page) => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("turnstile", { render: renderWidget, remove: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());
  const google = () => screen.findByRole("button", { name: /Google/ });

  it("uses the site key it receives at request time and waits for the token", async () => {
    render(page("site-key-of-this-stack"));
    expect(await google()).toBeDisabled();
    await waitFor(() => expect(renderWidget).toHaveBeenCalled());
    const options = renderWidget.mock.calls[0][1];
    expect(options).toMatchObject({ sitekey: "site-key-of-this-stack", action: "authenticate" });

    act(() => options.callback("token-1"));
    expect(await google()).toBeEnabled();
    fireEvent.click(await google());
    await waitFor(() => expect(social).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "google" }),
      expect.objectContaining({ headers: { "x-captcha-response": "token-1" } }),
    ));
  });

  it("shows no widget and blocks nothing when Turnstile is off", async () => {
    render(page(null));
    expect(await google()).toBeEnabled();
    expect(screen.queryByText(/security check/i)).toBeNull();
    expect(renderWidget).not.toHaveBeenCalled();
  });
});
