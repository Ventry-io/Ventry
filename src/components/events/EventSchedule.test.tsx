import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import EventSchedule from "./EventSchedule";

const times = { startTime: "2026-05-03T19:00", endTime: "2026-05-03T20:00" };

describe("EventSchedule", () => {
  it("links a session to its route and its place, by the same key as the map", () => {
    render(<EventSchedule hasRoutes venueLocations={[{ id: "p1", name: "Panel room 1" }]} schedule={[
      { title: "", ...times },
      { title: "IT Furs Meetup", locationId: "p1", location: "Old name", ...times },
      { id: "item 2", title: "Dance", locationId: "p1", ...times },
    ]} />);
    expect(screen.getByRole("link", { name: "Route to IT Furs Meetup" }).getAttribute("href")).toBe("#go-1");
    expect(screen.getByRole("link", { name: "Route to Dance" }).getAttribute("href")).toBe("#go-item%202");
    expect(screen.getAllByRole("link", { name: "Show Panel room 1 on the map" })[0].getAttribute("href")).toBe("#map-p1");
  });

  it("offers the route without a room too, so the map can say what is missing, but none to an outdoor place", () => {
    render(<EventSchedule hasRoutes outdoorIds={["gate"]} venueLocations={[{ id: "gate", name: "Gate" }]} schedule={[
      { title: "Unplaced", ...times }, { title: "Barbecue", locationId: "gate", ...times },
    ]} />);
    expect(screen.getByRole("link", { name: "Route to Unplaced" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Route to Barbecue" })).toBeNull();
    expect(screen.getByRole("link", { name: "Show Gate on the map" })).toBeTruthy();
  });

  it("offers no route for a location that is only text", () => {
    render(<EventSchedule venueLocations={[]} schedule={[{ title: "Opening", location: "Main Stage", ...times }]} />);
    expect(screen.getByText("Main Stage")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
