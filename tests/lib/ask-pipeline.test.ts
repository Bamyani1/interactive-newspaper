import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reformulateQuery: vi.fn(),
  collectCandidates: vi.fn(),
  rankEvidence: vi.fn(),
  gatherEditionEvidence: vi.fn(),
  gatherFrontPageEvidence: vi.fn(),
  writeAnswerStream: vi.fn(),
  generateFollowUps: vi.fn(),
  findPreparedAnswer: vi.fn(),
  embedQuery: vi.fn(),
  retrieveCandidates: vi.fn(),
}));

vi.mock("@/src/lib/query-reformulator", () => ({
  reformulateQuery: mocks.reformulateQuery,
  fallbackFtsQuery: (q: string) => q.toLowerCase(),
}));
vi.mock("@/src/lib/evidence", () => ({
  collectCandidates: mocks.collectCandidates,
  rankEvidence: mocks.rankEvidence,
  gatherEditionEvidence: mocks.gatherEditionEvidence,
  gatherFrontPageEvidence: mocks.gatherFrontPageEvidence,
}));
vi.mock("@/src/lib/answer-writer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/lib/answer-writer")>()),
  writeAnswerStream: mocks.writeAnswerStream,
  generateFollowUps: mocks.generateFollowUps,
}));
vi.mock("@/src/lib/prepared-answers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/lib/prepared-answers")>()),
  findPreparedAnswer: mocks.findPreparedAnswer,
}));
vi.mock("@/src/lib/embeddings", () => ({ embedQuery: mocks.embedQuery }));
vi.mock("@/src/lib/retrieval", () => ({ retrieveCandidates: mocks.retrieveCandidates }));
vi.mock("@/src/lib/db", () => ({
  fetchYearDigest: vi.fn(),
  queryArchiveCoverage: vi.fn(),
  runWithDbTimeout: (_op: string, fn: () => unknown) => fn(),
}));
vi.mock("@/src/lib/rag-serving-pointer", () => ({ loadServingPointer: vi.fn() }));
vi.mock("@/src/lib/rag-index-config", () => ({
  getRagRetrievalConfig: () => ({ corpusVersion: "c", activeIndexBuildId: "b", mode: "versioned" }),
}));
vi.mock("@/src/lib/conversation-store", () => ({
  formatHistoryForPrompt: () => "Q: Earlier?\nA: Earlier answer.",
}));

import {
  AskPipelineError,
  plannedSearchWindow,
  runAskPipeline,
  type AskPipelineEvent,
  type AskPipelineParams,
  type AskPipelineResult,
} from "@/src/lib/ask-pipeline";
import type { EvidenceArticle, EvidenceSet } from "@/src/lib/evidence";

function article(
  id: string,
  period = 0,
  overrides: Partial<EvidenceArticle> = {}
): EvidenceArticle {
  return {
    id,
    editionDate: id.slice(0, 10),
    category: "News",
    headline: `Headline ${id}`,
    summary: "Summary",
    byline: null,
    bodyPlain: "Body",
    distance: null,
    source: "both",
    imageUrls: [],
    imageCaptions: [],
    relevanceScore: 0.8,
    period,
    ...overrides,
  };
}

function evidence(overrides: Partial<EvidenceSet> = {}): EvidenceSet {
  return {
    kind: "search",
    periods: [
      { startDate: "1950-01-01", endDate: "1959-12-31", label: "1950s" },
      { startDate: "2000-01-01", endDate: "2006-12-31", label: "2000s" },
    ],
    holdings: [],
    articles: [article("1955-03-01-1", 0), article("2004-03-01-2", 1), article("2004-03-01-3", 1)],
    nearest: [],
    method: "hybrid",
    candidatesSearched: 64,
    rankingDegraded: false,
    retrievalTimeMs: 100,
    rerankTimeMs: 50,
    ...overrides,
  };
}

const plan = (overrides: Record<string, unknown> = {}) => ({
  embeddingQuery: "cost of college",
  ftsQuery: "tuition OR cost",
  mode: "text",
  complexity: "complex",
  coverageIntent: "none",
  questionType: "broad",
  ...overrides,
});

function writerYields(answer: string, citedIds: string[], extra: Record<string, unknown> = {}) {
  mocks.writeAnswerStream.mockImplementation(async function* () {
    yield { type: "delta", text: answer };
    yield {
      type: "done",
      answer,
      citations: citedIds.map((articleId) => ({
        articleId,
        headline: "H",
        editionDate: articleId.slice(0, 10),
      })),
      outcome: "answered",
      truncated: false,
      firstTokenMs: 900,
      generationTimeMs: 4000,
      model: "claude-sonnet-5-5",
      ...extra,
    };
  });
}

function params(overrides: Partial<AskPipelineParams> = {}): AskPipelineParams {
  return {
    question: "How did students describe the cost of college?",
    explicitFilters: {},
    conversationHistory: [],
    signal: new AbortController().signal,
    requestId: "req-1",
    retrievalTimeoutMs: 10_000,
    allowPrepared: true,
    ...overrides,
  };
}

async function run(p: AskPipelineParams) {
  const events: AskPipelineEvent[] = [];
  for await (const event of runAskPipeline(p)) events.push(event);
  const last = events.at(-1);
  if (last?.type !== "result") throw new Error("no result");
  return { events, result: last.result as AskPipelineResult };
}

const labels = (events: AskPipelineEvent[]) =>
  events.map((e) => (e.type === "stage" ? `stage:${e.name}` : e.type));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findPreparedAnswer.mockResolvedValue(null);
  mocks.reformulateQuery.mockResolvedValue(plan());
  mocks.embedQuery.mockResolvedValue([0.1]);
  mocks.retrieveCandidates.mockResolvedValue({ articles: [], method: "none" });
  mocks.collectCandidates.mockResolvedValue({
    candidates: new Array(64).fill(null),
    periods: evidence().periods,
  });
  mocks.rankEvidence.mockResolvedValue(evidence());
  mocks.generateFollowUps.mockResolvedValue(["What about the 1970s?"]);
  writerYields("Tuition rose [1955-03-01-1, 2004-03-01-2].", ["1955-03-01-1", "2004-03-01-2"]);
});

describe("live answers", () => {
  it("announces each step as it starts, then the sources, the words and the result", async () => {
    const { events, result } = await run(params());

    expect(labels(events)).toEqual([
      "stage:reformulate",
      "stage:retrieve",
      "stage:rerank",
      "sources",
      "stage:generate",
      "delta",
      "result",
    ]);
    expect(events[2]).toMatchObject({ detail: "64 articles, 1950s to 2000s" });
    expect(result).toMatchObject({
      outcome: "answered",
      confidence: "medium",
      followUps: ["What about the 1970s?"],
      meta: { questionType: "broad", firstTokenMs: 900, writerModel: "claude-sonnet-5-5" },
    });
    // Only what the answer cites is listed under Sources.
    expect(result.sourceArticles.map((s) => s.id)).toEqual(["1955-03-01-1", "2004-03-01-2"]);
  });

  it("reads a class's issues even when the reader asks for photographs", async () => {
    mocks.reformulateQuery.mockResolvedValue(
      plan({
        questionType: "overview",
        mode: "visual",
        classYear: 1985,
        startDate: "1981-08-01",
        endDate: "1985-06-30",
      })
    );
    mocks.gatherFrontPageEvidence.mockResolvedValue(evidence({ kind: "front-pages" }));
    await run(params());

    expect(mocks.gatherFrontPageEvidence.mock.calls[0][0]).toMatchObject({
      classYear: 1985,
      visual: true,
      filters: { startDate: "1981-08-01", endDate: "1985-06-30" },
    });
    expect(mocks.collectCandidates).not.toHaveBeenCalled();
    expect(mocks.writeAnswerStream.mock.calls[0][0]).toMatchObject({ classYear: 1985 });

    vi.clearAllMocks();
    mocks.reformulateQuery.mockResolvedValue(plan({ questionType: "overview", mode: "visual" }));
    mocks.rankEvidence.mockResolvedValue(evidence());
    mocks.collectCandidates.mockResolvedValue({ candidates: [], periods: [] });
    await run(params());
    expect(mocks.gatherFrontPageEvidence).not.toHaveBeenCalled();
  });

  it("keeps the reader's filter dates over the planner's", async () => {
    mocks.reformulateQuery.mockResolvedValue(
      plan({ startDate: "1970-01-01", endDate: "1979-12-31" })
    );
    await run(params({ explicitFilters: { startDate: "1980-01-01", endDate: "1980-12-31" } }));

    expect(mocks.collectCandidates.mock.calls[0][0].filters).toMatchObject({
      startDate: "1980-01-01",
      endDate: "1980-12-31",
    });
  });

  it("searches the reader's own words alongside planning, on a first question only", async () => {
    await run(params());
    expect(mocks.embedQuery).toHaveBeenCalledTimes(1);
    expect(mocks.retrieveCandidates).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    mocks.rankEvidence.mockResolvedValue(evidence());
    mocks.collectCandidates.mockResolvedValue({ candidates: [], periods: [] });
    mocks.reformulateQuery.mockResolvedValue(plan());
    writerYields("Yes [1955-03-01-1].", ["1955-03-01-1"]);
    await run(
      params({
        question: "Which of those were letters?",
        conversationHistory: [
          {
            question: "Earlier?",
            answer: "Earlier answer.",
            citedArticleIds: [],
            citationSnapshots: [],
            timestamp: 0,
          },
        ],
      })
    );
    expect(mocks.embedQuery).not.toHaveBeenCalled();
    // The judge reads a follow-up with the question it follows.
    expect(mocks.collectCandidates.mock.calls[0][0].judgeQuery).toContain("Earlier?");
  });

  it("reads a named issue directly, and searches when the archive has none near it", async () => {
    mocks.reformulateQuery.mockResolvedValue(
      plan({ questionType: "edition", editionDate: "1960-01-13" })
    );
    mocks.gatherEditionEvidence.mockResolvedValue(
      evidence({
        kind: "edition",
        periods: [{ startDate: "1960-01-13", endDate: "1960-01-13", label: "1960" }],
        articles: [article("1960-01-13-0", 0, { page: 1 })],
      })
    );
    writerYields("The front page led with [1960-01-13-0].", ["1960-01-13-0"]);
    const { events } = await run(params({ question: "What was in the January 13, 1960 issue?" }));

    expect(events[1]).toMatchObject({ type: "stage", name: "retrieve", detail: "1960-01-13" });
    expect(mocks.collectCandidates).not.toHaveBeenCalled();

    mocks.gatherEditionEvidence.mockResolvedValue(null);
    await run(params({ question: "What was in the January 13, 1960 issue?" }));
    expect(mocks.collectCandidates).toHaveBeenCalledTimes(1);
  });
});

describe("plannedSearchWindow", () => {
  // The Flemming article about 1956 ran 1957-01-09; the 1985 Le Bijou
  // editor's reply to critics ran 1986-02-07.
  it("adds three months before and four after a lookup's stated year", () => {
    const window = plannedSearchWindow(
      plan({ questionType: "lookup", startDate: "1985-01-01", endDate: "1985-12-31" }) as never
    );
    expect(window).toEqual({ startDate: "1984-10-01", endDate: "1986-04-30" });
  });

  // The spring-1984 English retirements were reported 1983-11-10.
  it("adds three months before a broad question's single year", () => {
    const window = plannedSearchWindow(
      plan({ questionType: "broad", startDate: "1984-01-01", endDate: "1984-12-31" }) as never
    );
    expect(window).toEqual({ startDate: "1983-10-01", endDate: "1984-12-31" });
  });

  it("keeps a broad year exact when the answer reports archive counts", () => {
    const window = plannedSearchWindow(
      plan({
        questionType: "broad",
        coverageIntent: "count",
        startDate: "1984-01-01",
        endDate: "1984-12-31",
      }) as never
    );
    expect(window).toEqual({ startDate: "1984-01-01", endDate: "1984-12-31" });
  });

  it("keeps a broad span of several years exact, so its decades stay whole", () => {
    const window = plannedSearchWindow(
      plan({ questionType: "broad", startDate: "1980-01-01", endDate: "1989-12-31" }) as never
    );
    expect(window).toEqual({ startDate: "1980-01-01", endDate: "1989-12-31" });
  });

  it("keeps a survey's year exact", () => {
    const window = plannedSearchWindow(
      plan({ questionType: "overview", startDate: "1985-01-01", endDate: "1985-12-31" }) as never
    );
    expect(window).toEqual({ startDate: "1985-01-01", endDate: "1985-12-31" });
  });
});

describe("answers without evidence", () => {
  it("says what the archive holds instead of writing when nothing passes", async () => {
    mocks.rankEvidence.mockResolvedValue(
      evidence({ articles: [], nearest: [article("1999-01-01-5")] })
    );
    const { events, result } = await run(params());

    expect(labels(events)).not.toContain("stage:generate");
    expect(mocks.writeAnswerStream).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: "no_evidence", confidence: "low" });
    expect(result.answer).toMatch(/No article in the archive answers this/);
    expect(result.sourceArticles.map((s) => s.id)).toEqual(["1999-01-01-5"]);
  });

  it("replaces an answer that cites nothing", async () => {
    writerYields("Students had many opinions.", []);
    const { result } = await run(params());

    expect(result.outcome).toBe("no_evidence");
    expect(result.answer).not.toContain("many opinions");
    expect(result.sourceArticles).toHaveLength(3);
  });

  it("keeps an answer that cites only the Archive records", async () => {
    const answer = "The 1950s ran the most homecoming stories per issue. [archive]";
    writerYields(answer, [], { archiveCited: true });
    const { result } = await run(params());

    expect(result).toMatchObject({ outcome: "answered", confidence: "medium", answer });
  });

  it("passes a writer failure on as an error result", async () => {
    writerYields("Sorry.", [], { outcome: "error", errorKind: "timeout" });
    const { result } = await run(params());

    expect(result).toMatchObject({ outcome: "error", errorKind: "timeout", citations: [] });
  });
});

describe("prepared answers", () => {
  const prepared = {
    question: "How did students describe the cost of college?",
    answer: "Tuition was a constant complaint [1955-03-01-1].",
    citations: [{ articleId: "1955-03-01-1", headline: "H", editionDate: "1955-03-01" }],
    sourceArticles: [{ id: "1955-03-01-1" }],
    followUps: ["And in the 1990s?"],
    confidence: "high",
    mode: "text",
    model: "claude-opus-5-5",
    indexBuildId: "b",
  };

  it("plays back a prepared answer without planning or searching", async () => {
    mocks.findPreparedAnswer.mockResolvedValue(prepared);
    const { events, result } = await run(params());

    expect(mocks.reformulateQuery).not.toHaveBeenCalled();
    expect(labels(events).slice(0, 2)).toEqual(["stage:generate", "sources"]);
    const text = events
      .filter((e): e is Extract<AskPipelineEvent, { type: "delta" }> => e.type === "delta")
      .map((e) => e.text)
      .join("");
    expect(text).toBe(prepared.answer);
    expect(result).toMatchObject({
      prepared: true,
      outcome: "answered",
      meta: { preparedAnswer: true },
    });
  });

  it.each([
    ["a regenerate", { allowPrepared: false }],
    ["a follow-up", { conversationHistory: [{ question: "Q", answer: "A" }] }],
    ["a filtered question", { explicitFilters: { category: "Sports" } }],
  ])("answers %s live", async (_name, overrides) => {
    mocks.findPreparedAnswer.mockResolvedValue(prepared);
    await run(params(overrides as Partial<AskPipelineParams>));

    expect(mocks.findPreparedAnswer).not.toHaveBeenCalled();
    expect(mocks.reformulateQuery).toHaveBeenCalled();
  });
});

describe("failures", () => {
  it.each([
    ["reformulate", () => mocks.reformulateQuery.mockRejectedValue(new Error("planner down"))],
    ["retrieve", () => mocks.collectCandidates.mockRejectedValue(new Error("search down"))],
    ["rerank", () => mocks.rankEvidence.mockRejectedValue(new Error("ranker down"))],
  ])("tags a %s failure with its step", async (stage, arrange) => {
    arrange();
    const error = await run(params()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AskPipelineError);
    expect(error).toMatchObject({ stage });
  });
});
