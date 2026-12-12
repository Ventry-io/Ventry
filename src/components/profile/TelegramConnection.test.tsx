import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import TelegramConnection from "./TelegramConnection";

const mockStatus = (status: unknown) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(status) }));

describe("TelegramConnection", () => {
  it("offers to connect when the bot is configured", async () => {
    mockStatus({ botUsername: "VentryBot", account: null });
    render(<TelegramConnection />);
    expect(await screen.findByRole("button", { name: "Connect Telegram" })).toBeEnabled();
  });

  it("hides itself when Telegram is not configured", async () => {
    mockStatus({ botUsername: null, account: null });
    const { container } = render(<TelegramConnection />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the verified account and privacy switch once connected", async () => {
    mockStatus({ botUsername: "VentryBot", account: { username: "fox", firstName: "Fox", showOnProfile: false } });
    render(<TelegramConnection />);
    expect(await screen.findByText("Connected as @fox")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /public profile/ })).not.toBeChecked();
  });
});
