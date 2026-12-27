import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OutdoorMap from "./OutdoorMap";

type MapProps = { onSelect: (id: string) => void; onFollowEnd: () => void; follow: string | null };
const shown = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("next/dynamic", () => ({ default: () => (props: MapProps) => { shown.props = props; return <div data-testid="map" data-follow={props.follow ?? "none"} />; } }));

const stage = { id: "stage", name: "Stage", description: "Big hall", lat: 52.002, lng: 13 };
const den = { id: "den", name: "Den", description: "", lat: 52.003, lng: 13 };

let onFix: PositionCallback;
let onFailure: PositionErrorCallback;
const clearWatch = vi.fn();
const request = vi.fn();
const fix = (lat: number, lng = 13) => act(async () => onFix({ coords: { latitude: lat, longitude: lng, accuracy: 5, speed: null, heading: null }, timestamp: Date.now() } as GeolocationPosition));
const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

function Page() {
  const [id, setId] = useState<string | null>("stage");
  return <OutdoorMap map={{ plan: null, locations: [stage, den] }} selectedId={id} onSelect={setId}
    sessions={[{ key: "a", title: "Opening", time: "8 PM", locationId: "stage" }, { key: "b", title: "Market", time: "9 PM", locationId: "den" }]} />;
}

beforeEach(() => {
  clearWatch.mockReset();
  vi.stubGlobal("fetch", request.mockReset());
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {
    geolocation: { watchPosition: (success: PositionCallback, failure: PositionErrorCallback) => { onFix = success; onFailure = failure; return 7; }, clearWatch },
  }));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("OutdoorMap", () => {
  it("shows the selected place with its sessions, without a route and without asking for the position", () => {
    render(<Page />);
    expect(screen.getByText("Opening")).toBeTruthy();
    expect(screen.queryByText("Market")).toBeNull();
    expect(onFix).toBeUndefined();
    expect(screen.queryByRole("button", { name: /route|start/i })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the position on request, sends it nowhere and stops following when the map is moved", async () => {
    render(<Page />);
    await click("My position");
    await fix(52);
    expect(screen.getByText(/222 m away in a straight line/)).toBeTruthy();
    expect(screen.getByTestId("map").dataset.follow).toBe("position");
    act(() => (shown.props as MapProps).onFollowEnd());
    expect(screen.getByTestId("map").dataset.follow).toBe("none");
    await click("My position");
    expect(screen.getByTestId("map").dataset.follow).toBe("position");
    await click("My position");
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(request).not.toHaveBeenCalled();
  });

  it("explains a blocked permission and stops watching", async () => {
    render(<Page />);
    await click("My position");
    act(() => onFailure({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError));
    expect(screen.getByText(/Location access is blocked/)).toBeTruthy();
    expect(clearWatch).toHaveBeenCalledWith(7);
  });
});
