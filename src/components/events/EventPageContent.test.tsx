// biome-ignore-all lint/correctness/useUniqueElementIds: fixture mirrors the fixed post/comment anchor ids
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyVenueMap } from "@/types/schemas/event/venue-map";
import EventPageContent from "./EventPageContent";

vi.mock("./site/PageBlocks", () => ({ default: () => <div>overview</div> }));

vi.mock("./map/AttendeeVenueMap", () => ({ default: ({ selectedId, here, goTo }: { selectedId: string | null; here: { name: string } | null; goTo: string | null }) => <div>map shows {selectedId ?? "nothing"}, visitor at {here?.name ?? "unknown"}{goTo && `, route to ${goTo}`}</div> }));

const renderPage = (props: Partial<Parameters<typeof EventPageContent>[0]> = {}) =>
  render(
    <EventPageContent
      blocks={[]}
      ctx={{} as never}
      slots={{}}
      {...props}
      community={<div id="post-p1">post<div id="post-p1-comment-c1">comment</div></div>}
    />,
  );

const withLobby = { ...emptyVenueMap(), locations: [{ id: "lobby", name: "Lobby", description: "", floorId: "g", x: 0.5, y: 0.5 }] };
const selectedTab = () => screen.getByRole("tab", { selected: true }).textContent;

describe("EventPageContent deep links", () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;

  afterEach(() => {
    window.history.replaceState(null, "", "/");
    scroll.mockClear();
  });

  it("opens the Community tab and scrolls to the comment from the URL hash", () => {
    window.history.replaceState(null, "", "/events/8#post-p1-comment-c1");
    renderPage();
    expect(selectedTab()).toBe("Community");
    expect(scroll.mock.contexts[0]).toBe(document.getElementById("post-p1-comment-c1"));
  });

  it("falls back to the post when the comment no longer exists", () => {
    window.history.replaceState(null, "", "/events/8#post-p1-comment-gone");
    renderPage();
    expect(scroll.mock.contexts[0]).toBe(document.getElementById("post-p1"));
  });

  it("opens the map at the linked place, and only when the event has a map", () => {
    window.history.replaceState(null, "", "/events/8#map-stage");
    const { unmount } = renderPage();
    expect(selectedTab()).toBe("Overview");
    expect(screen.queryByRole("tab", { name: "Map" })).toBeNull();
    unmount();

    renderPage({ venueMap: emptyVenueMap() });
    expect(selectedTab()).toBe("Map");
    expect(scroll.mock.contexts.at(-1)).toBe(screen.getByRole("tabpanel", { name: "Map" }));
    expect(screen.getByText("map shows stage, visitor at unknown")).toBeTruthy();
  });

  it("opens the map with the visitor's position from a scanned code", () => {
    window.history.replaceState(null, "", "/events/8#here-lobby");
    renderPage({ venueMap: withLobby });
    expect(selectedTab()).toBe("Map");
    expect(screen.getByText("map shows nothing, visitor at Lobby")).toBeTruthy();
  });

  it("opens a route from the schedule, remembers the position and does not repeat the route later", () => {
    window.history.replaceState(null, "", "/events/8#here-lobby");
    renderPage({ venueMap: withLobby, sessions: [{ key: "item 1", title: "IT Furs Meetup", time: "8 PM", locationId: "panel" }] });
    fireEvent.click(screen.getByRole("tab", { name: "Schedule" }));
    act(() => {
      window.history.pushState(null, "", "/events/8#go-item%201");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(selectedTab()).toBe("Map");
    expect(screen.getByText("map shows panel, visitor at Lobby, route to item 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Schedule" }));
    fireEvent.click(screen.getByRole("tab", { name: "Map" }));
    expect(screen.getByText("map shows panel, visitor at Lobby")).toBeTruthy();
  });

  it("opens the map without a route for a session that does not exist", () => {
    window.history.replaceState(null, "", "/events/8#go-gone");
    renderPage({ venueMap: withLobby });
    expect(screen.getByText("map shows nothing, visitor at unknown")).toBeTruthy();
  });

  it("reacts to hashchange while already on the page", () => {
    window.history.replaceState(null, "", "/events/8");
    renderPage();
    expect(selectedTab()).toBe("Overview");

    act(() => {
      window.history.pushState(null, "", "/events/8#post-p1");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(selectedTab()).toBe("Community");
  });
});
