import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchFrontPageArticles: vi.fn(),
  fetchClassStories: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({
  fetchFrontPageArticles: mocks.fetchFrontPageArticles,
  fetchClassStories: mocks.fetchClassStories,
  queryPeriodHoldings: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/src/lib/embeddings", () => ({}));
vi.mock("@/src/lib/reranker", () => ({}));
vi.mock("@/src/lib/retrieval", () => ({}));

import { gatherFrontPageEvidence } from "@/src/lib/evidence";

function article(id: string, page = 1) {
  return {
    id,
    editionDate: id.slice(0, 10),
    category: "news",
    headline: `Headline ${id}`,
    summary: "",
    byline: null,
    bodyPlain: "Body.",
    distance: null,
    source: "fts" as const,
    imageUrls: [],
    imageCaptions: [],
    page,
    position: 0,
    isHero: page === 1,
  };
}

function gather(overrides: { classYear?: number; visual?: boolean } = {}) {
  return gatherFrontPageEvidence({
    filters: { startDate: "1985-08-01", endDate: "1989-06-30" },
    signal: new AbortController().signal,
    requestId: "test",
    ...overrides,
  });
}

describe("gatherFrontPageEvidence for a class year", () => {
  beforeEach(() => {
    mocks.fetchFrontPageArticles.mockReset();
    mocks.fetchClassStories.mockReset();
    mocks.fetchFrontPageArticles.mockResolvedValue([
      article("1985-10-04-0"),
      article("1987-09-30-0"),
      article("1989-03-29-0"),
    ]);
    mocks.fetchClassStories.mockResolvedValue([
      article("1986-09-05-4", 3),
      article("1987-09-30-0"),
    ]);
  });

  it("adds the class's own stories to the lead stories, once each, in date order", async () => {
    const set = await gather({ classYear: 1989 });

    expect(mocks.fetchClassStories.mock.calls[0][0]).toMatchObject({ classYear: 1989 });
    expect(set?.articles.map((a) => a.id)).toEqual([
      "1985-10-04-0",
      "1986-09-05-4",
      "1987-09-30-0",
      "1989-03-29-0",
    ]);
  });

  it("reads only lead stories for a span that is not a class", async () => {
    const set = await gather();

    expect(mocks.fetchClassStories).not.toHaveBeenCalled();
    expect(set?.articles).toHaveLength(3);
  });

  it("keeps the lead stories when the class's own stories fail", async () => {
    mocks.fetchClassStories.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const set = await gather({ classYear: 1989 });
    expect(set?.articles).toHaveLength(3);
  });

  it("asks only for photographs when the reader wants them, and steps aside when none exist", async () => {
    mocks.fetchFrontPageArticles.mockResolvedValue([]);
    mocks.fetchClassStories.mockResolvedValue([]);

    expect(await gather({ classYear: 1989, visual: true })).toBeNull();
    expect(mocks.fetchFrontPageArticles.mock.calls[0][0]).toMatchObject({ withImages: true });
    expect(mocks.fetchClassStories.mock.calls[0][0]).toMatchObject({ withImages: true });
  });
});
