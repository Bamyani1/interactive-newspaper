import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countMentionsByYear: vi.fn(),
  topicTimeline: vi.fn(),
  retrieveCandidates: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({
  countMentionsByYear: mocks.countMentionsByYear,
  topicTimeline: mocks.topicTimeline,
  queryPeriodHoldings: vi.fn().mockResolvedValue([]),
  searchArticlesFuzzy: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/src/lib/embeddings", () => ({ embedQuery: vi.fn().mockResolvedValue([0.1]) }));
vi.mock("@/src/lib/reranker", () => ({}));
vi.mock("@/src/lib/retrieval", () => ({ retrieveCandidates: mocks.retrieveCandidates }));

import { collectCandidates, countedWords } from "@/src/lib/evidence";
import type { ReformulatedQuery } from "@/src/lib/query-reformulator";

function plan(overrides: Partial<ReformulatedQuery> = {}): ReformulatedQuery {
  return {
    embeddingQuery: "q",
    ftsQuery: "protest photograph",
    mode: "text",
    complexity: "complex",
    coverageIntent: "count",
    questionType: "count",
    ...overrides,
  };
}

function collect(overrides: Partial<ReformulatedQuery> = {}) {
  return collectCandidates({
    question: "When did The Transcript first and last print protest photographs?",
    judgeQuery: "q",
    plan: plan(overrides),
    filters: {},
    timeoutMs: 1_000,
    signal: new AbortController().signal,
    requestId: "test",
  });
}

describe("countedWords", () => {
  it("leaves photo words out of what is counted", () => {
    expect(countedWords("protest photograph")).toBe("protest");
    expect(countedWords('"homecoming parade" photos')).toBe('"homecoming parade"');
    expect(countedWords('"protest photos"')).toBe('"protest"');
    expect(countedWords("pictures")).toBe("");
  });
});

describe("collectCandidates", () => {
  beforeEach(() => {
    mocks.countMentionsByYear.mockReset();
    mocks.topicTimeline.mockReset();
    mocks.retrieveCandidates.mockReset();
    mocks.retrieveCandidates.mockResolvedValue({
      articles: [],
      method: "hybrid",
      retrievalTimeMs: 0,
      rawFts: [],
      rawVector: [],
      signals: { fts: { status: "success", count: 0 }, vector: { status: "success", count: 0 } },
    });
    mocks.countMentionsByYear.mockResolvedValue([
      { year: "1971", matchingArticles: 3, articles: 90, editions: 3 },
    ]);
    mocks.topicTimeline.mockResolvedValue([
      {
        decade: "1970s",
        articles: 3,
        withPhotos: 1,
        firstDate: "1971-04-29",
        lastDate: "1975-02-05",
        firstPhotoDate: "1971-04-29",
        lastPhotoDate: "1971-04-29",
      },
    ]);
  });

  // A "first and last photographs" question planned as a count once got a
  // count of the word "photograph" (0 a year) and no timeline at all.
  it("gives a count question the topic timeline, counting the topic, not the word photograph", async () => {
    const pool = await collect();

    expect(mocks.countMentionsByYear.mock.calls[0][0]).toBe("protest");
    expect(mocks.topicTimeline.mock.calls[0][0]).toBe("protest");
    expect(pool.mentionsByYear?.query).toBe("protest");
    expect(pool.topicTimeline?.decades[0].lastPhotoDate).toBe("1971-04-29");
  });

  it("counts nothing when only photo words were planned", async () => {
    const pool = await collect({ ftsQuery: "photographs" });

    expect(mocks.countMentionsByYear).not.toHaveBeenCalled();
    expect(mocks.topicTimeline).not.toHaveBeenCalled();
    expect(pool.mentionsByYear).toBeUndefined();
  });
});
