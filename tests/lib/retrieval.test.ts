import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  embedQueryMock,
  fuseArticleResultsMock,
  queryArticlesByEmbeddingMock,
  searchArticlesForRagMock,
} = vi.hoisted(() => ({
  embedQueryMock: vi.fn(),
  fuseArticleResultsMock: vi.fn(),
  queryArticlesByEmbeddingMock: vi.fn(),
  searchArticlesForRagMock: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({
  fuseArticleResults: fuseArticleResultsMock,
  queryArticlesByEmbedding: queryArticlesByEmbeddingMock,
  searchArticlesForRag: searchArticlesForRagMock,
}));
vi.mock("@/src/lib/embeddings", () => ({ embedQuery: embedQueryMock }));

import { RetrievalSignalsUnavailableError, retrieveCandidates } from "@/src/lib/retrieval";
import { RAG_EMBEDDING_MODEL, RAG_TEXT_EMBEDDING_INPUT_VERSION } from "@/src/lib/rag-model-config";

type LogEntry = Record<string, unknown>;
type LogSpy = { mock: { calls: unknown[][] } };

function parsedLogs(spy: LogSpy): LogEntry[] {
  return spy.mock.calls.map((call) => JSON.parse(String(call[0])) as LogEntry);
}

/** The most recent "retrieval completed" telemetry line. */
function lastRetrievalLog(spy: LogSpy): LogEntry {
  const entries = parsedLogs(spy).filter((entry) => entry.msg === "retrieval completed");
  expect(entries.length).toBeGreaterThan(0);
  return entries[entries.length - 1];
}

function darkVectorWarning(spy: LogSpy): LogEntry | undefined {
  return parsedLogs(spy).find((entry) =>
    String(entry.msg).startsWith("vector signal returned 0 rows")
  );
}

const ftsCandidate = {
  id: "1965-03-15-4",
  editionDate: "1965-03-15",
  category: "Sports",
  headline: "Bishops Win",
  summary: "Summary",
  byline: null,
  bodyPlain: "Body",
  distance: null,
  source: "fts" as const,
  imageUrls: [],
  imageCaptions: [],
  matchedPassages: ["Lexical evidence"],
};

const vectorCandidate = {
  ...ftsCandidate,
  distance: 0.2,
  source: "vector" as const,
  matchedPassages: [],
};

function candidateParams(overrides: Record<string, unknown> = {}) {
  return {
    embeddingQuery: "semantic",
    ftsQuery: "keywords",
    limit: 20,
    vectorWeight: 0.6,
    onlyWithImages: false,
    ...overrides,
  };
}

function resetHappyPath() {
  embedQueryMock.mockResolvedValue([0.1, 0.2]);
  searchArticlesForRagMock.mockResolvedValue([ftsCandidate]);
  queryArticlesByEmbeddingMock.mockResolvedValue([vectorCandidate]);
  fuseArticleResultsMock.mockReturnValue([{ ...ftsCandidate, source: "both" as const }]);
}

describe("canonical RAG retrieval", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("RAG_ACTIVE_INDEX_BUILD_ID", "build-test");
    vi.stubEnv("RAG_CORPUS_VERSION", "corpus-test");
    vi.clearAllMocks();
    resetHappyPath();
  });

  it("starts lexical and embedding/vector branches independently", async () => {
    const controller = new AbortController();
    const result = await retrieveCandidates(
      candidateParams({
        filters: { category: "Sports" },
        timeoutMs: 5000,
        signal: controller.signal,
        requestId: "req-1",
      })
    );

    expect(searchArticlesForRagMock).toHaveBeenCalledWith("keywords", {
      limit: 20,
      category: "Sports",
      startDate: undefined,
      endDate: undefined,
      onlyWithImages: false,
      timeoutMs: 5000,
      signal: controller.signal,
      temporalStratify: false,
    });
    expect(embedQueryMock).toHaveBeenCalledWith("semantic", {
      signal: controller.signal,
      requestId: "req-1",
      kind: "text",
    });
    expect(queryArticlesByEmbeddingMock).toHaveBeenCalledWith([0.1, 0.2], {
      limit: 20,
      category: "Sports",
      startDate: null,
      endDate: null,
      onlyWithImages: false,
      timeoutMs: 5000,
      signal: controller.signal,
      temporalStratify: false,
    });
    expect(result).toMatchObject({
      method: "hybrid",
      signals: {
        fts: { status: "success", count: 1 },
        vector: { status: "success", count: 1 },
      },
    });
  });

  it("embeds a photo search with the image model's query vector", async () => {
    await retrieveCandidates(candidateParams({ onlyWithImages: true }));
    expect(embedQueryMock).toHaveBeenCalledWith(
      "semantic",
      expect.objectContaining({ kind: "image" })
    );
  });

  it("stratifies across months for wide date ranges but not narrow ones", async () => {
    await retrieveCandidates(
      candidateParams({
        filters: { startDate: "1986-01-01", endDate: "1986-12-31" },
      })
    );
    expect(queryArticlesByEmbeddingMock).toHaveBeenLastCalledWith(
      [0.1, 0.2],
      expect.objectContaining({ temporalStratify: true })
    );

    await retrieveCandidates(
      candidateParams({
        filters: { startDate: "1986-03-01", endDate: "1986-03-31" },
      })
    );
    expect(queryArticlesByEmbeddingMock).toHaveBeenLastCalledWith(
      [0.1, 0.2],
      expect.objectContaining({ temporalStratify: false })
    );
  });

  it("returns FTS results when query embedding fails", async () => {
    embedQueryMock.mockRejectedValue(new Error("embedding unavailable"));
    const result = await retrieveCandidates(candidateParams());

    expect(result.method).toBe("fts");
    expect(result.articles).toEqual([ftsCandidate]);
    expect(result.signals.vector.status).toBe("failed");
    expect(queryArticlesByEmbeddingMock).not.toHaveBeenCalled();
  });

  it("returns vector results when FTS fails", async () => {
    searchArticlesForRagMock.mockRejectedValue(new Error("FTS unavailable"));
    const result = await retrieveCandidates(candidateParams());

    expect(result.method).toBe("vector");
    expect(result.articles).toEqual([vectorCandidate]);
    expect(result.signals.fts.status).toBe("failed");
  });

  it("reports FTS truthfully when the configured vector label has no rows", async () => {
    queryArticlesByEmbeddingMock.mockResolvedValue([]);
    const result = await retrieveCandidates(candidateParams());

    expect(result.method).toBe("fts");
    expect(result.rawVector).toEqual([]);
    expect(fuseArticleResultsMock).toHaveBeenCalledWith([], [ftsCandidate], {
      limit: 20,
      vectorWeight: 0.6,
    });
  });

  it("reports method 'none' when both signals succeed with zero rows", async () => {
    searchArticlesForRagMock.mockResolvedValue([]);
    queryArticlesByEmbeddingMock.mockResolvedValue([]);
    fuseArticleResultsMock.mockReturnValue([]);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const result = await retrieveCandidates(candidateParams());

    expect(result.method).toBe("none");
    expect(result.articles).toEqual([]);
    expect(result.signals.fts).toEqual({ status: "success", count: 0 });
    expect(result.signals.vector).toEqual({ status: "success", count: 0 });
    expect(lastRetrievalLog(info).method).toBe("none");
    info.mockRestore();
  });

  it("labels config-derived log fields as configured, not as served-table facts", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    await retrieveCandidates(candidateParams());

    const entry = lastRetrievalLog(info);
    expect(entry.configuredEmbeddingModel).toBe(RAG_EMBEDDING_MODEL);
    expect(entry.configuredTextEmbeddingInputVersion).toBe(RAG_TEXT_EMBEDDING_INPUT_VERSION);
    // The old names read as facts about the served table; they must be gone.
    expect(entry).not.toHaveProperty("embeddingModel");
    expect(entry).not.toHaveProperty("textEmbeddingInputVersion");
    info.mockRestore();
  });

  it("warns with the literal serving filter when the vector leg goes dark", async () => {
    vi.stubEnv("RAG_RETRIEVAL_MODE", "versioned");
    vi.stubEnv("RAG_ACTIVE_INDEX_BUILD_ID", "build-live");
    queryArticlesByEmbeddingMock.mockResolvedValue([]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await retrieveCandidates(candidateParams());

    expect(darkVectorWarning(warn)).toMatchObject({
      level: "warn",
      route: "/api/ask",
      stage: "retrieve",
      signal: "vector",
      msg: "vector signal returned 0 rows while full-text returned rows; run npm run rag:health",
      servedTable: "article_chunks",
      vectorFilter: {
        indexBuildId: "build-live",
        embeddingModel: RAG_EMBEDDING_MODEL,
        embeddingInputVersion: RAG_TEXT_EMBEDDING_INPUT_VERSION,
      },
    });
    warn.mockRestore();
  });

  it("stays quiet when the vector leg returns rows, or when neither leg does", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await retrieveCandidates(candidateParams());
    expect(darkVectorWarning(warn)).toBeUndefined();

    searchArticlesForRagMock.mockResolvedValue([]);
    queryArticlesByEmbeddingMock.mockResolvedValue([]);
    fuseArticleResultsMock.mockReturnValue([]);
    await retrieveCandidates(candidateParams());
    // Both legs empty is an ordinary empty-result question, not a dark leg.
    expect(darkVectorWarning(warn)).toBeUndefined();
    warn.mockRestore();
  });

  it("throws a typed error only when neither signal succeeds", async () => {
    searchArticlesForRagMock.mockRejectedValue(new Error("FTS unavailable"));
    embedQueryMock.mockRejectedValue(new Error("embedding unavailable"));

    await expect(retrieveCandidates(candidateParams())).rejects.toMatchObject({
      name: "RetrievalSignalsUnavailableError",
      ftsError: expect.any(Error),
      vectorError: expect.any(Error),
    });
    await expect(retrieveCandidates(candidateParams())).rejects.toBeInstanceOf(
      RetrievalSignalsUnavailableError
    );
  });

  // The pipeline embeds the reader's question once and shares it across
  // every period's search instead of paying for one embedding per search.
  it("uses a supplied query embedding instead of embedding again", async () => {
    await retrieveCandidates(candidateParams({ queryEmbedding: Promise.resolve([0.3, 0.4]) }));

    expect(embedQueryMock).not.toHaveBeenCalled();
    expect(queryArticlesByEmbeddingMock).toHaveBeenCalledWith([0.3, 0.4], expect.anything());
  });
});
