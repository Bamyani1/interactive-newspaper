import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { StoryReader } from "@/features/campus-map/components/StoryReader";
import type { BuildingStory } from "@/features/campus-map/lib/stories";

// the reader caches editions by date for the whole session, so each test
// uses its own date
const story = (editionDate: string, articleId = `${editionDate}-3`): BuildingStory => ({
  articleId,
  editionDate,
  headline: "Organ rebuilt in Gray Chapel",
  kind: "about",
  reason: "The chapel's organ is rebuilt for its fiftieth year.",
});

const edition = (date: string) => ({
  articles: [
    {
      id: `${date}-3`,
      headline: "ORGAN REBUILT IN GRAY CHAPEL",
      byline: "By Jane Doe",
      fullText: "<p>The organ was rebuilt.</p><p>It sounds better.</p>",
      category: "Campus News",
      imageUrls: ["https://example.test/organ.webp"],
      imageCaptions: ["The new pipes"],
    },
  ],
});

describe("StoryReader", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders nothing without a story", () => {
    const { container } = render(<StoryReader story={null} onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("loads the edition and shows the story's text, byline and photo", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify(edition("1960-01-13")), { status: 200 })
    );
    render(<StoryReader story={story("1960-01-13")} onClose={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent(/loading/i);
    expect(await screen.findByText("The organ was rebuilt.")).toBeInTheDocument();
    expect(screen.getByText("It sounds better.")).toBeInTheDocument();
    expect(screen.getByText("By Jane Doe")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "The new pipes" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/editions/1960-01-13");
    expect(screen.getByRole("link", { name: /open full edition/i })).toHaveAttribute(
      "href",
      "/edition/1960-01-13?article=1960-01-13-3"
    );
  });

  it("says so when the story is no longer in its edition", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify(edition("1961-02-02")), { status: 200 })
    );
    render(<StoryReader story={story("1961-02-02", "1961-02-02-99")} onClose={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/no longer in its edition/i);
  });

  it("says so when the edition cannot be loaded", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("", { status: 500 }));
    render(<StoryReader story={story("1962-03-03")} onClose={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be loaded/i);
  });

  it("moves focus to the back button, and closes on Escape and on Back", () => {
    vi.mocked(fetch).mockReturnValue(new Promise(() => {}));
    const onClose = vi.fn();
    render(<StoryReader story={story("1963-04-04")} onClose={onClose} />);
    const back = screen.getByRole("button", { name: /back to the building/i });
    expect(back).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(back);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
