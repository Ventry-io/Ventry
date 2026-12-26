import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { directRoute, fetchWalkingRoute, type WalkingRoute } from "@/lib/events/navigation";
import OutdoorMap from "./OutdoorMap";

type MapProps = { onSelect: (id: string) => void; onFollowEnd: () => void; follow: string | null };
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => (props: MapProps) => { shown.props = props; return <div data-testid="map" data-follow={props.follow ?? "none"} />; } }));
vi.mock("@/lib/events/navigation", async original => ({ ...await original<typeof import("@/lib/events/navigation")>(), fetchWalkingRoute: vi.fn() }));

const stage = { id: "stage", name: "Stage", description: "Big hall", lat: 52.002, lng: 13 };
const den = { id: "den", name: "Den", description: "", lat: 52.003, lng: 13 };
// Straight north to the stage, 222 m.
const route: WalkingRoute = { ...directRoute({ lat: 52, lng: 13 }, stage), startGap: 0, endGap: 0, steps: [{ instruction: "Head north", direction: "straight", at: 0 }, { instruction: "Turn left", direction: "left", at: 150 }] };

let onFix: PositionCallback;
let onFailure: PositionErrorCallback;
const clearWatch = vi.fn();
const fix = (lat: number, lng = 13) => act(async () => onFix({ coords: { latitude: lat, longitude: lng, accuracy: 5, speed: null, heading: null }, timestamp: Date.now() } as GeolocationPosition));
const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

function Page() {
  const [id, setId] = useState<string | null>("stage");
  return <OutdoorMap map={{ plan: null, locations: [stage, den] }} selectedId={id} onSelect={setId}
    sessions={[{ key: "a", title: "Opening", time: "8 PM", locationId: "stage" }, { key: "b", title: "Market", time: "9 PM", locationId: "den" }]} />;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(fetchWalkingRoute).mockReset().mockResolvedValue(route);
  clearWatch.mockReset();
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {
    geolocation: { watchPosition: (success: PositionCallback, failure: PositionErrorCallback) => { onFix = success; onFailure = failure; return 7; }, clearWatch },
  }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const navigate = async () => {
  render(<Page />);
  await click("Route");
  await fix(52);
  await click("Start");
};

describe("OutdoorMap", () => {
  it("shows the selected place with its sessions and does not ask for the position", () => {
    render(<Page />);
    expect(screen.getByText("Opening")).toBeTruthy();
    expect(screen.queryByText("Market")).toBeNull();
    expect(onFix).toBeUndefined();
    expect(fetchWalkingRoute).not.toHaveBeenCalled();
  });

  it("previews the route, guides along it and reports the arrival", async () => {
    await navigate();
    expect(fetchWalkingRoute).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("map").dataset.follow).toBe("heading");
    await fix(52.0009);
    expect(screen.getByRole("status").textContent).toBe("50 mTurn left");
    await fix(52.00195);
    expect(screen.getByRole("status").textContent).toBe("You have arrived at Stage");
    await click("Done");
    expect(screen.getByRole("button", { name: "Route" })).toBeTruthy();
  });

  it("asks for a new route only after two fixes off the path, and not too often", async () => {
    await navigate();
    await fix(52.0005, 13.002);
    await fix(52.0005, 13.002);
    expect(fetchWalkingRoute).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 11_000);
    await fix(52.0005);
    await fix(52.0005, 13.002);
    expect(fetchWalkingRoute).toHaveBeenCalledTimes(1);
    await fix(52.0005, 13.002);
    expect(fetchWalkingRoute).toHaveBeenCalledTimes(2);
  });

  it("falls back to the direct line when routing fails, then retries", async () => {
    vi.mocked(fetchWalkingRoute).mockRejectedValueOnce(new Error("503"));
    await navigate();
    expect(screen.getByText(/dotted line shows the direction/)).toBeTruthy();
    vi.setSystemTime(Date.now() + 11_000);
    await fix(52.0001);
    await waitFor(() => expect(screen.queryByText(/route could not be updated/)).toBeNull());
    expect(fetchWalkingRoute).toHaveBeenCalledTimes(2);
  });

  it("keeps the destination while navigating and stops following when the map is moved", async () => {
    await navigate();
    act(() => (shown.props as MapProps).onSelect("den"));
    expect(screen.getByRole("button", { name: "End" })).toBeTruthy();
    expect(screen.queryByText("Market")).toBeNull();
    act(() => (shown.props as MapProps).onFollowEnd());
    expect(screen.getByTestId("map").dataset.follow).toBe("none");
    await click("Center on my position");
    expect(screen.getByTestId("map").dataset.follow).toBe("heading");
  });

  it("explains a blocked permission and stops watching", async () => {
    render(<Page />);
    await click("Route");
    act(() => onFailure({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError));
    expect(screen.getByText(/Location access is blocked/)).toBeTruthy();
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(fetchWalkingRoute).not.toHaveBeenCalled();
  });
});
