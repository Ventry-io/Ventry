// biome-ignore-all lint/correctness/useUniqueElementIds: fixture mirrors the fixed post/comment anchor ids
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EventPageContent from "./EventPageContent";

vi.mock("./site/PageBlocks", () => ({ default: () => <div>overview</div> }));

const renderPage = () =>
  render(
    <EventPageContent
      blocks={[]}
      ctx={{} as never}
      slots={{}}
      community={<div id="post-p1">post<div id="post-p1-comment-c1">comment</div></div>}
    />,
  );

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
