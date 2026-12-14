import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Article, SectionId } from "@/src/types";
import { EditionDateClient } from "@/src/app/edition/[date]/EditionDateClient";
import { editionHref } from "@/shared/navigation/editionNavigation";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/features/archive", () => ({
  useArchive: () => ({ editions: ["1980-10-09"], hasEditions: true }),
}));
vi.mock("@/features/time-controls", () => ({ TimeControls: () => null }));
vi.mock("@/features/navigation", () => ({ NavigationSidebar: () => null }));
vi.mock("@/features/context-panel/components/ContextSidebar", () => ({
  ContextSidebar: () => null,
}));
vi.mock("@/features/navigation/components/MobileNav", () => ({ MobileNav: () => null }));
// the feed shows which section is open and prints its articles with their DOM ids
vi.mock("@/features/news-feed", () => ({
  NewsFeed: ({ activeSection, articles }: { activeSection: SectionId; articles: Article[] }) => (
    <div>
      <p data-testid="section">{activeSection}</p>
      {articles
        .filter((a) => a.category === activeSection)
        .map((a) => (
          <article key={a.id} id={`article-${a.id}`} />
        ))}
    </div>
  ),
}));
vi.mock("@/features/news-feed/components/NewsFeed", () => ({ SECTION_ORDER: [] }));
vi.mock("@/shared", () => ({
  PageShell: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));

const article = (id: string, category: Article["category"]): Article => ({
  id,
  date: "1980-10-09",
  category,
  headline: id,
  summary: "",
  fullText: "",
  imageUrls: [],
  page: 1,
  isHero: false,
  isFeatured: false,
  imageCaptions: [],
});

const articles = [article("1980-10-09-1", "News"), article("1980-10-09-20", "Sports")];

describe("opening an edition at one article", () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  afterEach(() => {
    scrollIntoView.mockReset();
  });

  it("links to the article by id", () => {
    expect(editionHref("1980-10-09", "1980-10-09-20")).toBe(
      "/edition/1980-10-09?article=1980-10-09-20"
    );
    expect(editionHref("1980-10-09", "a b/c")).toBe("/edition/1980-10-09?article=a%20b%2Fc");
    expect(editionHref("1980-10-09")).toBe("/edition/1980-10-09");
  });

  it("opens the article's own section and scrolls it into view", async () => {
    render(
      <EditionDateClient
        currentDate="1980-10-09"
        focusArticleId="1980-10-09-20"
        articles={articles}
        ads={[]}
        publicationInfo=""
      />
    );
    expect(screen.getByTestId("section")).toHaveTextContent("Sports");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.contexts[0]).toHaveProperty("id", "article-1980-10-09-20");
  });

  it("opens on the top stories without one", () => {
    render(
      <EditionDateClient currentDate="1980-10-09" articles={articles} ads={[]} publicationInfo="" />
    );
    expect(screen.getByTestId("section")).toHaveTextContent("Top");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
