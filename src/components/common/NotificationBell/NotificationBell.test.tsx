import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NotificationBell from "./NotificationBell";

vi.mock("./useNotificationStream", () => ({ useNotificationStream: () => {} }));

const notification = {
  id: "n1",
  type: "EVENT",
  title: "Registration updated: Summer Con",
  body: null,
  link: "/events/7#registration",
  read: false,
  createdAt: new Date().toISOString(),
};

describe("NotificationBell", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockImplementation(async (url: string) =>
      new Response(JSON.stringify(url.startsWith("/api/notifications?") ? { notifications: [notification], unreadCount: 1 } : {})),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("links to the notification target, marks it read on click and never deletes it", async () => {
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));

    const link = await screen.findByRole("link", { name: notification.title });
    expect(link.getAttribute("href")).toBe("/events/7#registration");

    link.addEventListener("click", (e) => e.preventDefault()); // jsdom cannot navigate
    fireEvent.click(link);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/notifications/n1/read", { method: "PATCH", body: JSON.stringify({ read: true }) }),
    );
    expect(fetchMock).not.toHaveBeenCalledWith("/api/notifications/n1", expect.objectContaining({ method: "DELETE" }));
  });

  it("toggles a notification back to unread", async () => {
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark as unread" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/notifications/n1/read", { method: "PATCH", body: JSON.stringify({ read: false }) }),
    );
  });

  it("fires hashchange when the target is on the current page", async () => {
    window.history.replaceState(null, "", "/events/7");
    const onHash = vi.fn();
    window.addEventListener("hashchange", onHash);
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("link", { name: notification.title }));

    expect(window.location.hash).toBe("#registration");
    expect(onHash).toHaveBeenCalled();
    window.removeEventListener("hashchange", onHash);
  });

  it("loads older pages with the cursor and appends them", async () => {
    const older = { ...notification, id: "n0", title: "Older one", link: null };
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("cursor=c1")) return new Response(JSON.stringify({ notifications: [older], nextCursor: null, unreadCount: 1 }));
      return new Response(JSON.stringify({ notifications: [notification], nextCursor: "c1", unreadCount: 1 }));
    });
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));

    expect(await screen.findByText("Older one")).toBeTruthy();
    expect(screen.getByText(notification.title)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("asks before clearing all notifications", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear all" }));

    expect(confirm).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/notifications", expect.objectContaining({ method: "DELETE" }));
    confirm.mockRestore();
  });
});
