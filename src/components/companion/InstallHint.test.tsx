import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ANDROID = "Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile";
const KEY = "ventry-companion-install-hint";
const DAY = 24 * 60 * 60 * 1000;
let InstallHint: typeof import("./InstallHint").default;
let InstallPage: typeof import("./InstallPage").default;

async function open(userAgent: string, standalone = false) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  vi.stubGlobal("matchMedia", () => ({ matches: standalone, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.resetModules();
  await import("@/lib/companion/install");
  InstallHint = (await import("./InstallHint")).default;
  InstallPage = (await import("./InstallPage")).default;
}
function offer(outcome = "accepted") {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: vi.fn(async () => ({ outcome })) });
  act(() => { window.dispatchEvent(event); });
  return event;
}
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const bar = () => screen.queryByRole("complementary", { name: "Install the app" });

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("InstallHint", () => {
  it("leads to the page about the companion", async () => {
    await open(ANDROID);
    render(<InstallHint />);
    expect(screen.getByRole("link", { name: "Learn more" })).toHaveAttribute("href", "/companion/install");
  });

  it("comes back two weeks after \"Not now\"", async () => {
    await open(ANDROID);
    render(<InstallHint />);
    await press("Not now");
    expect(bar()).toBeNull();
    cleanup();
    vi.setSystemTime(Date.now() + 13 * DAY);
    render(<InstallHint />);
    expect(bar()).toBeNull();
    cleanup();
    vi.setSystemTime(Date.now() + 2 * DAY);
    render(<InstallHint />);
    expect(bar()).not.toBeNull();
  });

  it("stays away on computers, in the installed app and after the installation", async () => {
    await open("Mozilla/5.0 (X11; Linux x86_64) Chrome/140");
    expect(offer().defaultPrevented).toBe(false);
    render(<InstallHint />);
    expect(bar()).toBeNull();
    cleanup();
    await open(ANDROID, true);
    render(<InstallHint />);
    expect(bar()).toBeNull();
    cleanup();
    await open(ANDROID);
    render(<InstallHint />);
    expect(bar()).not.toBeNull();
    act(() => { window.dispatchEvent(new Event("appinstalled")); });
    expect(bar()).toBeNull();
  });
});

describe("after the app was removed", () => {
  it("shows the hint and the button again with the next offer", async () => {
    await open(ANDROID);
    act(() => { window.dispatchEvent(new Event("appinstalled")); });
    await open(ANDROID);
    render(<InstallHint />);
    expect(bar()).toBeNull();
    offer();
    expect(bar()).not.toBeNull();
    render(<InstallPage />);
    expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument();
  });

  it("still respects \"Don't show again\"", async () => {
    localStorage.setItem(KEY, "closed");
    await open(ANDROID);
    offer();
    render(<InstallHint />);
    expect(bar()).toBeNull();
  });
});

describe("InstallPage", () => {
  it("installs with an offer that came before the page opened", async () => {
    await open(ANDROID);
    const event = offer();
    expect(event.defaultPrevented).toBe(true);
    render(<InstallPage />);
    expect(screen.getByText(/hardly any storage/)).toBeInTheDocument();
    await press("Install");
    expect(event.prompt).toHaveBeenCalledOnce();
    expect(screen.queryByText(/hardly any storage/)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("is installed");
    expect(localStorage.getItem(KEY)).toBe("installed");
  });

  it("explains the menu after a \"no\" in the browser dialog and hides the hint only for now", async () => {
    await open(ANDROID);
    offer("dismissed");
    render(<InstallPage />);
    await press("Install");
    expect(screen.getByRole("status")).toHaveTextContent("open the browser menu");
    expect(Number(localStorage.getItem(KEY))).toBeGreaterThan(Date.now());
  });

  it("never shows the hint again after \"Don't show again\", and keeps this only in the browser", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await open(ANDROID);
    render(<InstallPage />);
    await press("Don't show again");
    expect(screen.queryByRole("button", { name: "Don't show again" })).toBeNull();
    expect(localStorage.getItem(KEY)).toBe("closed");
    expect(fetch).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 1000 * DAY);
    render(<InstallHint />);
    expect(bar()).toBeNull();
  });

  it("explains the way of each device", async () => {
    await open(ANDROID);
    render(<InstallPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking");
    await wait();
    expect(screen.getByRole("status")).toHaveTextContent("open the browser menu");
    cleanup();
    await open("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    render(<InstallPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Share menu");
    cleanup();
    await open("Mozilla/5.0 (X11; Linux x86_64) Chrome/140");
    render(<InstallPage />);
    expect(screen.getByRole("status")).toHaveTextContent("made for phones");
    expect(screen.queryByRole("button", { name: "Don't show again" })).toBeNull();
  });
});
