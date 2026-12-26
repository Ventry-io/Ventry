import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyVenueMap, type VenuePlace, venuePlaces } from "@/types/schemas/event/venue-map";
import type { ScheduleItem } from "@/lib/events/schedule";
import ScheduleCalendarBuilder from "./ScheduleCalendarBuilder";

type CalendarEvent = { id: string; title: string; start: string; end?: string };
type CalendarProps = { ref: { current: unknown }; initialView: string; customButtons: { pickDate: { hint: string; click: () => void } }; events: CalendarEvent[]; eventDrop: (info: object) => void; select: (info: object) => void; eventClick: (info: object) => void };

vi.mock("@fullcalendar/timegrid", () => ({ default: {} }));
vi.mock("@fullcalendar/daygrid", () => ({ default: {} }));
vi.mock("@fullcalendar/interaction", () => ({ default: {} }));
const gotoDate = vi.hoisted(() => vi.fn());
vi.mock("@fullcalendar/react", () => ({
  default: ({ ref, initialView, customButtons, events, select, eventClick, eventDrop }: CalendarProps) => (
    <>
      <button type="button" ref={() => { ref.current = { getApi: () => ({ gotoDate }) }; }} onClick={customButtons.pickDate.click}>{customButtons.pickDate.hint} in {initialView}</button>
      <button type="button" onClick={() => select({ allDay: false, startStr: "2026-05-03T10:00", endStr: "2026-05-03T11:00", view: { calendar: { unselect: () => {} } } })}>New</button>
      <button type="button" onClick={() => eventDrop({ event: { id: events[0]?.id, allDay: false, startStr: "2026-05-04T21:00:00+02:00", endStr: "2026-05-04T22:00:00+02:00" } })}>Drop</button>
      {events.map(({ start, end, ...event }) => (
        <button key={event.id} type="button" onClick={() => eventClick({ event: { ...event, startStr: start, endStr: end } })}>{event.title}</button>
      ))}
    </>
  ),
}));

const places: VenuePlace[] = [{ id: "p1", name: "Panel 1" }, { id: "p2", name: "Panel 2" }];
const session = (extra: Partial<ScheduleItem>): ScheduleItem => ({ id: "s", title: "Opening", startTime: "2026-05-03T19:00", endTime: "2026-05-03T20:00", ...extra });
const onChange = vi.fn<(items: ScheduleItem[]) => void>();
const open = (items: ScheduleItem[], venueLocations = places) => {
  render(<ScheduleCalendarBuilder items={items} onChange={onChange} venueLocations={venueLocations} />);
  fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
  fireEvent.click(screen.getByRole("button", { name: items.length ? "Opening" : "New" }));
};
const mapSwitch = () => screen.getByRole("switch", { name: "Pick the location from the venue map" });
const pick = (name: string) => {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Location" }));
  fireEvent.click(screen.getByRole("option", { name }));
};
const save = () => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  return onChange.mock.calls[0][0][0];
};

describe("ScheduleCalendarBuilder locations", () => {
  beforeEach(() => onChange.mockClear());

  it("offers only places on the map for a new session and links the picked one", () => {
    open([]);
    expect(mapSwitch()).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Location" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Session title"), { target: { value: "Fursuit repair" } });
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Location" }));
    expect(screen.getAllByRole("option").map(option => option.textContent)).toEqual(["No location", "Panel 1", "Panel 2"]);
    fireEvent.click(screen.getByRole("option", { name: "Panel 2" }));
    expect(save()).toMatchObject({ title: "Fursuit repair", locationId: "p2", location: "Panel 2" });
  });

  it("saves free text without a link when the switch is off", () => {
    open([session({ locationId: "p1", location: "Panel 1" })]);
    fireEvent.click(mapSwitch());
    fireEvent.change(screen.getByRole("textbox", { name: "Location" }), { target: { value: "Parking lot" } });
    const saved = save();
    expect(saved.location).toBe("Parking lot");
    expect(saved.locationId).toBeUndefined();
  });

  it("keeps the text of a session whose location is not on the map", () => {
    open([session({ location: "Main Stage" })]);
    expect(mapSwitch()).not.toBeChecked();
    expect(screen.getByRole("textbox", { name: "Location" })).toHaveValue("Main Stage");
    expect(save()).toMatchObject({ location: "Main Stage" });
  });

  it("can link such a session to a place", () => {
    open([session({ location: "Main Stage" })]);
    fireEvent.click(mapSwitch());
    pick("Panel 1");
    expect(save()).toMatchObject({ locationId: "p1", location: "Panel 1" });
  });

  it("links text that has the name of a place", () => {
    open([session({ location: "panel 1 " })]);
    expect(mapSwitch()).toBeChecked();
    expect(save()).toMatchObject({ locationId: "p1", location: "Panel 1" });
  });

  it("does not guess between two places with the same name", () => {
    open([session({ location: "Lounge" })], [{ id: "a", name: "Lounge", floor: "Ground floor" }, { id: "b", name: "Lounge", floor: "First floor" }]);
    expect(mapSwitch()).not.toBeChecked();
    fireEvent.click(mapSwitch());
    pick("Lounge, First floor");
    expect(save()).toMatchObject({ locationId: "b", location: "Lounge" });
  });

  it("falls back to text when the linked place was deleted from the map", () => {
    open([session({ locationId: "gone", location: "Old room" })]);
    expect(mapSwitch()).not.toBeChecked();
    const saved = save();
    expect(saved.location).toBe("Old room");
    expect(saved.locationId).toBeUndefined();
  });

  it("shows only the text field without a venue map", () => {
    open([session({ location: "Main Stage" })], []);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Location" })).toHaveValue("Main Stage");
  });
});

describe("ScheduleCalendarBuilder overview", () => {
  const items = [
    session({ id: "late", title: "Dance", locationId: "p1", location: "Panel 1", startTime: "2026-05-04T21:00", endTime: "2026-05-04T23:00" }),
    session({ title: "Opening", location: "Main Stage" }),
  ];
  const Editor = ({ initial = items }: { initial?: ScheduleItem[] }) => {
    const [value, setValue] = useState(initial);
    return <ScheduleCalendarBuilder items={value} onChange={next => { onChange(next); setValue(next); }} venueLocations={places} eventStartDate={new Date(2026, 4, 3, 10)} eventEndDate={new Date(2026, 4, 5, 10)} />;
  };
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const day = (name: string) => within(screen.getByRole("region", { name }));
  beforeEach(() => onChange.mockClear());

  it("lists every day of the event with its sessions, also empty days", () => {
    render(<Editor />);
    expect(day("Sunday, May 3").getByRole("button", { name: "Edit Opening" }).textContent).toMatch(/7:00 PM to 8:00 PM.*Main Stage \(not on the map\)/);
    expect(day("Monday, May 4").getByRole("button", { name: "Edit Dance" })).toBeTruthy();
    expect(day("Tuesday, May 5").getByText("No sessions on this day.")).toBeTruthy();
  });

  it("filters by day and by text", () => {
    render(<Editor />);
    click("Mon, May 4 (1)");
    expect(screen.queryByRole("button", { name: "Edit Opening" })).toBeNull();
    click("All days (2)");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "main st" } });
    expect(screen.getByRole("button", { name: "Edit Opening" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Dance" })).toBeNull();
  });

  it("adds a session right after the last one of the day", () => {
    render(<Editor />);
    click("Add session on Sunday, May 3");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Session title"), { target: { value: "Meetup" } });
    click("Save");
    expect(onChange.mock.lastCall?.[0]).toHaveLength(3);
    expect(onChange.mock.lastCall?.[0][2]).toMatchObject({ title: "Meetup", startTime: "2026-05-03T20:00", endTime: "2026-05-03T21:00" });
  });

  it("moves the end with the start and refuses an end before the start", () => {
    render(<Editor />);
    click("Edit Dance");
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "2026-05-05T10:00" } });
    expect(screen.getByLabelText("End time")).toHaveValue("2026-05-05T12:00");
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "2026-05-05T09:00" } });
    expect(screen.getByText("The end must be after the start.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("duplicates only on save and keeps the original", () => {
    render(<Editor />);
    click("Duplicate Dance");
    expect(onChange).not.toHaveBeenCalled();
    click("Save");
    const saved = onChange.mock.lastCall?.[0] ?? [];
    expect(saved).toHaveLength(3);
    expect(saved[2]).toMatchObject({ title: "Dance", locationId: "p1" });
    expect(saved[2].id).not.toBe("late");
  });

  it("brings a deleted session back to its position", () => {
    render(<Editor />);
    click("Delete Dance");
    expect(onChange.mock.lastCall?.[0]).toEqual([items[1]]);
    click("Undo");
    expect(onChange.mock.lastCall?.[0]).toEqual(items);
  });

  it("starts with the month and goes to a date from the date picker", () => {
    const showPicker = vi.fn();
    HTMLInputElement.prototype.showPicker = showPicker;
    render(<Editor />);
    click("Calendar");
    click("Pick a date in dayGridMonth");
    expect(showPicker).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("Go to date"), { target: { value: "2026-08-15" } });
    expect(gotoDate).toHaveBeenCalledExactlyOnceWith("2026-08-15");
  });

  it("saves dragged sessions without a time zone, like the dialog", () => {
    render(<Editor />);
    click("Calendar");
    click("Drop");
    expect(onChange.mock.lastCall?.[0][0]).toMatchObject({ startTime: "2026-05-04T21:00", endTime: "2026-05-04T22:00" });
  });
});

it("names the floor of a place only if there are several floors", () => {
  const floor = (id: string, name: string) => ({ id, name, url: null, widthMeters: 60, aspect: 0.6 });
  const map = { ...emptyVenueMap(), floors: [floor("g", "Ground floor")], locations: [{ id: "a", name: "Lounge", description: "", floorId: "g", x: 0.5, y: 0.5 }] };
  expect(venuePlaces(map)).toEqual([{ id: "a", name: "Lounge" }]);
  expect(venuePlaces({ ...map, floors: [...map.floors, floor("f", "First floor")] })).toEqual([{ id: "a", name: "Lounge", floor: "Ground floor" }]);
});
