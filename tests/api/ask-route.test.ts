import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, type NextResponse } from "next/server";

// The route's own jobs: validation, budget, history, dedup, deadline, the
// SSE / JSON reply shapes, error classification, and storing the turn. The
// pipeline behind it is mocked here and tested in tests/lib/ask-pipeline.test.ts.
const {
  MockQuotaExhaustedError,
  MockDbTimeoutError,
  MockSignalsUnavailableError,
  MockAskPipelineError,
  MockDailyBudgetExceededError,
} = vi.hoisted(() => {
  class MockQuotaExhaustedError extends Error {
    constructor(op: string) {
      super(`quota exhausted (${op})`);
      this.name = "QuotaExhaustedError";
    }
  }
  class MockDbTimeoutError extends Error {
    constructor(op: string, timeoutMs: number) {
      super(`Database operation timed out: ${op} after ${timeoutMs}ms`);
      this.name = "DbTimeoutError";
    }
  }
  class MockSignalsUnavailableError extends Error {
    constructor(
      public readonly ftsError: unknown,
      public readonly vectorError: unknown
    ) {
      super("Both full-text and vector retrieval signals failed.");
      this.name = "RetrievalSignalsUnavailableError";
    }
  }
  class MockAskPipelineError extends Error {
    constructor(
      public readonly stage: string,
      public readonly cause: unknown
    ) {
      super(cause instanceof Error ? cause.message : String(cause));
      this.name = "AskPipelineError";
    }
  }
  class MockDailyBudgetExceededError extends Error {
    constructor(
      public readonly spentUsd: number,
      public readonly budgetUsd: number,
      public readonly scope: "online_daily" | "evaluation_run" = "online_daily"
    ) {
      super("budget exceeded");
      this.name = "DailyBudgetExceededError";
    }
  }
  return {
    MockQuotaExhaustedError,
    MockDbTimeoutError,
    MockSignalsUnavailableError,
    MockAskPipelineError,
    MockDailyBudgetExceededError,
  };
});

const { rateLimiterBuckets } = vi.hoisted(() => ({ rateLimiterBuckets: [] as string[] }));

vi.mock("@/src/lib/ask-pipeline", () => ({
  runAskPipeline: vi.fn(),
  AskPipelineError: MockAskPipelineError,
}));
vi.mock("@/src/lib/embeddings", () => ({ QuotaExhaustedError: MockQuotaExhaustedError }));
vi.mock("@/src/lib/db", () => ({ DbTimeoutError: MockDbTimeoutError }));
vi.mock("@/src/lib/retrieval", () => ({
  RetrievalSignalsUnavailableError: MockSignalsUnavailableError,
}));
vi.mock("@/src/lib/cost-tracker", () => ({
  checkDailyBudget: vi.fn(),
  DailyBudgetExceededError: MockDailyBudgetExceededError,
  secondsUntilBudgetReset: () => 3600,
}));
vi.mock("@/src/lib/rate-limit", () => ({
  createRateLimiter: (options: { bucket: string }) => {
    rateLimiterBuckets.push(options.bucket);
    return () => ({ allowed: true, resetAt: Date.now() + 60000 });
  },
  getClientIp: () => "127.0.0.1",
}));
vi.mock("@/src/lib/conversation-store", () => ({
  deleteLatestTurn: vi.fn(),
  getConversationHistory: vi.fn(),
  addConversationTurn: vi.fn(),
  newSessionId: vi.fn(() => "test-session-id"),
}));
vi.mock("@/src/lib/analytics/record", () => ({ trackServerEvent: vi.fn() }));

import {
  POST,
  _setGlobalDeadlineForTests,
  _clearAskDedupForTests,
  _askDedupInternalsForTests,
} from "@/src/app/api/ask/route";
import { runAskPipeline, type AskPipelineEvent } from "@/src/lib/ask-pipeline";
import { trackServerEvent } from "@/src/lib/analytics/record";
import { checkDailyBudget } from "@/src/lib/cost-tracker";
import {
  addConversationTurn,
  deleteLatestTurn,
  getConversationHistory,
} from "@/src/lib/conversation-store";

const runMock = runAskPipeline as unknown as ReturnType<typeof vi.fn>;

function makeRequest(body: Record<string, unknown>, opts: { stream?: boolean } = {}): NextRequest {
  const url = opts.stream
    ? "http://localhost:3000/api/ask?stream=1"
    : "http://localhost:3000/api/ask";
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function readSseEvents(
  response: Response | NextResponse
): Promise<Array<Record<string, unknown>>> {
  const text = await response.text();
  return text
    .split("\n\n")
    .map((frame) => frame.trim().match(new RegExp("^data:\\s*(.*)$", "s"))?.[1])
    .filter((data): data is string => Boolean(data))
    .map((data) => JSON.parse(data) as Record<string, unknown>);
}

const source = {
  id: "1960-01-07-0",
  headline: "Test Headline",
  editionDate: "1960-01-07",
  category: "News",
  summary: "Summary",
  byline: null,
  bodySnippet: "Body",
  distance: null,
  imageUrls: [],
  imageCaptions: [],
};

const meta = {
  retrievalTimeMs: 10,
  generationTimeMs: 20,
  articlesSearched: 40,
  method: "hybrid" as const,
  questionType: "lookup" as const,
};

function result(overrides: Record<string, unknown> = {}) {
  return {
    answer: "The paper said so [1960-01-07-0].",
    citations: [
      { articleId: source.id, headline: source.headline, editionDate: source.editionDate },
    ],
    confidence: "high",
    outcome: "answered",
    mode: "text",
    sourceArticles: [source],
    followUps: ["What next?"],
    meta,
    ...overrides,
  };
}

const happyEvents = (): AskPipelineEvent[] => [
  { type: "stage", name: "reformulate" },
  { type: "stage", name: "retrieve" },
  { type: "stage", name: "rerank", detail: "40 articles, 1960 to 1960" },
  { type: "sources", mode: "text", sourceArticles: [source], meta: { method: "hybrid" } },
  { type: "stage", name: "generate" },
  { type: "delta", text: "The paper said so" },
  { type: "delta", text: " [1960-01-07-0]." },
  { type: "result", result: result() } as unknown as AskPipelineEvent,
];

/** The pipeline yields these events, then throws `error` if given. */
function pipelineYields(events: AskPipelineEvent[], error?: unknown) {
  runMock.mockImplementation(async function* () {
    for (const event of events) yield event;
    if (error) throw error;
  });
}

function pipelineHangs() {
  runMock.mockImplementation(async function* () {
    yield { type: "stage", name: "reformulate" };
    await new Promise(() => {});
  });
}

const callParams = (call = 0) => runMock.mock.calls[call][0] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  _clearAskDedupForTests();
  pipelineYields(happyEvents());
  (checkDailyBudget as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  (getConversationHistory as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (addConversationTurn as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  (deleteLatestTurn as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, deleted: true });
});

describe("request validation", () => {
  it.each([
    [{}, /Missing required field/],
    [{ question: "   " }, /cannot be empty/],
    [{ question: "x".repeat(1001) }, /too long/],
    [{ question: "q", sessionId: "not a session" }, /sessionId/],
    [
      { question: "q", sessionId: "11111111-1111-4111-8111-111111111111", regenerate: "yes" },
      /regenerate must be an object/,
    ],
    [{ question: "q", regenerate: { previousQuestion: "earlier" } }, /requires sessionId/],
    [{ question: "q", filters: { category: "Weather" } }, /category/],
    [{ question: "q", filters: { startDate: "1960-02-30" } }, /startDate/],
    [{ question: "q", filters: { startDate: "1970-01-01", endDate: "1960-01-01" } }, /after/],
  ])("rejects %j with a typed 400", async (body, message) => {
    const response = await POST(makeRequest(body));
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.kind).toBe("bad_request");
    expect(json.message).toMatch(message);
    expect(runMock).not.toHaveBeenCalled();
  });

  it("leaves rate limiting to the middleware", () => {
    expect(rateLimiterBuckets).toEqual([]);
  });
});

describe("pipeline input", () => {
  const sessionId = "11111111-1111-4111-8111-111111111111";

  it("passes the question, the caller's filters and the stored history", async () => {
    const history = [{ question: "Earlier?", answer: "Earlier answer." }];
    (getConversationHistory as ReturnType<typeof vi.fn>).mockResolvedValue(history);

    await POST(
      makeRequest({ question: "  Which ones?  ", sessionId, filters: { category: "Sports" } })
    );

    expect(callParams()).toMatchObject({
      question: "Which ones?",
      explicitFilters: { category: "Sports" },
      conversationHistory: history,
      allowPrepared: true,
    });
  });

  it("drops the superseded turn before reading history on regenerate, and never plays a prepared answer", async () => {
    const order: string[] = [];
    (deleteLatestTurn as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("delete");
      return { ok: true, deleted: true };
    });
    (getConversationHistory as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("read");
      return [];
    });

    await POST(
      makeRequest({ question: "Again?", sessionId, regenerate: { previousQuestion: "Again?" } })
    );

    expect(order).toEqual(["delete", "read"]);
    expect(deleteLatestTurn).toHaveBeenCalledWith(sessionId, "Again?");
    expect(callParams().allowPrepared).toBe(false);
  });

  it("never deletes a stored turn for an ordinary question", async () => {
    await POST(makeRequest({ question: "Fresh?", sessionId }));
    expect(deleteLatestTurn).not.toHaveBeenCalled();
  });

  it("answers without context when the history read hangs", async () => {
    vi.useFakeTimers();
    try {
      (getConversationHistory as ReturnType<typeof vi.fn>).mockImplementation(
        () => new Promise(() => {})
      );
      const pending = POST(makeRequest({ question: "Follow-up?", sessionId }));
      await vi.advanceTimersByTimeAsync(2_000);
      const response = await pending;

      expect(response.status).toBe(200);
      expect(callParams().conversationHistory).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("daily budget", () => {
  it("refuses with a typed 429 and never runs the pipeline", async () => {
    (checkDailyBudget as ReturnType<typeof vi.fn>).mockRejectedValue(
      new MockDailyBudgetExceededError(2.1, 2)
    );
    const response = await POST(makeRequest({ question: "Anything?" }));
    const json = await response.json();

    expect(response.status).toBe(429);
    expect(json).toMatchObject({ kind: "budget", stage: "budget", retryAfterSec: 3600 });
    expect(response.headers.get("Retry-After")).toBe("3600");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("keeps the reader's answer when a regenerate is refused", async () => {
    (checkDailyBudget as ReturnType<typeof vi.fn>).mockRejectedValue(
      new MockDailyBudgetExceededError(2.1, 2)
    );
    await POST(
      makeRequest({
        question: "Again?",
        sessionId: "11111111-1111-4111-8111-111111111111",
        regenerate: { previousQuestion: "Again?" },
      })
    );
    expect(deleteLatestTurn).not.toHaveBeenCalled();
  });
});

describe("JSON reply", () => {
  it("returns the answer, its sources and follow-ups, and stores the turn first", async () => {
    let stored = false;
    (addConversationTurn as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise<void>((resolve) => setTimeout(() => ((stored = true), resolve()), 30))
    );

    const response = await POST(makeRequest({ question: "What happened?" }));
    const json = await response.json();

    expect(stored).toBe(true);
    expect(response.status).toBe(200);
    expect(json).toMatchObject({
      question: "What happened?",
      answer: "The paper said so [1960-01-07-0].",
      confidence: "high",
      mode: "text",
      sessionId: "test-session-id",
      sourceArticles: [{ id: source.id }],
      followUpQuestions: ["What next?"],
      meta: { method: "hybrid", questionType: "lookup" },
    });
    expect(json.meta.totalTimeMs).toEqual(expect.any(Number));
    const [sessionId, question, answer, sourceIds, snapshots] = (
      addConversationTurn as ReturnType<typeof vi.fn>
    ).mock.calls[0];
    expect([sessionId, question, answer, sourceIds]).toEqual([
      "test-session-id",
      "What happened?",
      "The paper said so [1960-01-07-0].",
      [source.id],
    ]);
    expect(snapshots).toEqual([expect.objectContaining({ articleId: source.id })]);
  });

  it("stores an honest no-evidence answer as context for the next turn", async () => {
    pipelineYields([
      {
        type: "result",
        result: result({ outcome: "no_evidence", citations: [], sourceArticles: [] }),
      } as unknown as AskPipelineEvent,
    ]);
    const response = await POST(makeRequest({ question: "Nothing?" }));

    expect(response.status).toBe(200);
    expect(addConversationTurn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["timeout", 504],
    ["rate_limit", 429],
    ["server", 500],
  ])("returns a writer failure (%s) as %i and stores nothing", async (errorKind, status) => {
    pipelineYields([
      {
        type: "result",
        result: result({ outcome: "error", errorKind, answer: "Sorry." }),
      } as unknown as AskPipelineEvent,
    ]);
    const response = await POST(makeRequest({ question: "Fails?" }));
    const json = await response.json();

    expect(response.status).toBe(status);
    expect(json).toMatchObject({ kind: errorKind, stage: "generate" });
    expect(addConversationTurn).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a planner failure",
      new MockAskPipelineError("reformulate", new Error("boom")),
      500,
      "server",
      "reformulate",
      /understand the question/,
    ],
    [
      "a ranking failure",
      new MockAskPipelineError("rerank", new Error("boom")),
      500,
      "server",
      "rerank",
      /Ranking sources failed/,
    ],
    [
      "a quota on either search leg",
      new MockAskPipelineError(
        "retrieve",
        new MockSignalsUnavailableError(new Error("fts down"), new MockQuotaExhaustedError("embed"))
      ),
      429,
      "rate_limit",
      "retrieve",
      /quota/,
    ],
    [
      "a search timeout",
      new MockAskPipelineError("retrieve", new MockDbTimeoutError("search", 150)),
      504,
      "timeout",
      "retrieve",
      /Retrieval took too long/,
    ],
    ["an untagged error", new Error("boom"), 500, "server", "unknown", /unexpected/],
  ])("classifies %s", async (_name, error, status, kind, stage, message) => {
    pipelineYields([], error);
    const response = await POST(makeRequest({ question: "Breaks?" }));
    const json = await response.json();

    expect(response.status).toBe(status);
    expect(json).toMatchObject({ kind, stage });
    expect(json.message).toMatch(message);
    expect(json.requestId).toEqual(expect.any(String));
    expect(addConversationTurn).not.toHaveBeenCalled();
  });

  it("returns 504 at the global deadline", async () => {
    _setGlobalDeadlineForTests(150);
    try {
      pipelineHangs();
      const start = Date.now();
      const response = await POST(makeRequest({ question: "Hangs forever" }));
      const json = await response.json();

      expect(response.status).toBe(504);
      expect(json).toMatchObject({ kind: "timeout", stage: "deadline" });
      expect(Date.now() - start).toBeLessThan(600);
    } finally {
      _setGlobalDeadlineForTests(null);
    }
  });

  it("counts the pre-pipeline awaits against the global deadline", async () => {
    _setGlobalDeadlineForTests(120);
    try {
      pipelineHangs();
      (getConversationHistory as ReturnType<typeof vi.fn>).mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve([]), 100))
      );
      const start = Date.now();
      const response = await POST(
        makeRequest({ question: "Slow session", sessionId: "11111111-1111-4111-8111-111111111111" })
      );

      expect(response.status).toBe(504);
      expect(Date.now() - start).toBeLessThan(250);
    } finally {
      _setGlobalDeadlineForTests(null);
    }
  });
});

describe("concurrent request dedup", () => {
  it("runs the pipeline once for identical concurrent requests", async () => {
    const responses = await Promise.all([
      POST(makeRequest({ question: "Same question?" })),
      POST(makeRequest({ question: "Same question?" })),
      POST(makeRequest({ question: "Same question?" })),
    ]);
    const bodies = await Promise.all(responses.map((r) => r.json()));

    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(new Set(bodies.map((b) => b.answer)).size).toBe(1);
    expect(runMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["questions", { question: "One" }, { question: "Two" }],
    [
      "filters",
      { question: "Same", filters: { category: "News" } },
      { question: "Same", filters: { category: "Sports" } },
    ],
    [
      "sessions",
      { question: "Same", sessionId: "11111111-1111-4111-8111-111111111111" },
      { question: "Same", sessionId: "22222222-2222-4222-8222-222222222222" },
    ],
  ])("does not share across different %s", async (_name, a, b) => {
    await Promise.all([POST(makeRequest(a)), POST(makeRequest(b))]);
    expect(runMock).toHaveBeenCalledTimes(2);
  });

  it("runs its own pipeline when the in-flight one failed", async () => {
    pipelineYields([], new Error("first call boom"));
    const first = await POST(makeRequest({ question: "Recover?" }));
    pipelineYields(happyEvents());
    const second = await POST(makeRequest({ question: "Recover?" }));

    expect(first.status).toBe(500);
    expect(second.status).toBe(200);
    expect(runMock).toHaveBeenCalledTimes(2);
  });

  it("reads a shared response body once however many requests wait on it", async () => {
    const jsonSpy = vi.fn().mockResolvedValue({ answer: "shared" });
    const cloneSpy = vi.fn(() => ({ json: jsonSpy }));
    const mockResponse = {
      clone: cloneSpy,
      status: 200,
      headers: {
        forEach: (cb: (v: string, k: string) => void) => cb("application/json", "content-type"),
      },
    } as unknown as NextResponse;
    const entry = _askDedupInternalsForTests.makeEntry(mockResponse);

    const [a, b] = await Promise.all([
      _askDedupInternalsForTests.getOrExtract(entry),
      _askDedupInternalsForTests.getOrExtract(entry),
    ]);
    const c = await _askDedupInternalsForTests.getOrExtract(entry);

    expect(cloneSpy).toHaveBeenCalledTimes(1);
    expect(a.body).toEqual({ answer: "shared" });
    expect(b).toEqual(a);
    expect(c).toBe(a);
  });
});

describe("streaming reply", () => {
  it("streams each step as it starts, the sources, the words, then done", async () => {
    const response = await POST(makeRequest({ question: "What happened?" }, { stream: true }));
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    const events = await readSseEvents(response);

    expect(events.map((e) => (e.type === "stage" ? `stage:${e.name}` : e.type))).toEqual([
      "stage:reformulate",
      "stage:retrieve",
      "stage:rerank",
      "metadata",
      "stage:generate",
      "delta",
      "delta",
      "done",
    ]);
    expect(events[2]).toMatchObject({
      detail: "40 articles, 1960 to 1960",
      elapsedMs: expect.any(Number),
    });
    expect(events[3]).toMatchObject({
      question: "What happened?",
      sourceArticles: [{ id: source.id }],
    });
    expect(
      events
        .filter((e) => e.type === "delta")
        .map((e) => e.text)
        .join("")
    ).toBe("The paper said so [1960-01-07-0].");
    expect(events[7]).toMatchObject({
      answer: "The paper said so [1960-01-07-0].",
      outcome: "answered",
      sessionId: "test-session-id",
      followUpQuestions: ["What next?"],
      meta: { questionType: "lookup", totalTimeMs: expect.any(Number) },
    });
  });

  it("stores the turn before sending done", async () => {
    let stored = false;
    (addConversationTurn as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise<void>((resolve) => setTimeout(() => ((stored = true), resolve()), 30))
    );
    const events = await readSseEvents(
      await POST(makeRequest({ question: "Race?" }, { stream: true }))
    );

    expect(stored).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("ends in an error event after partial words when the pipeline throws", async () => {
    pipelineYields(
      [
        { type: "stage", name: "generate" },
        { type: "delta", text: "Partial" },
      ],
      new MockAskPipelineError("generate", new Error("writer crashed"))
    );
    const events = await readSseEvents(
      await POST(makeRequest({ question: "Breaks?" }, { stream: true }))
    );

    expect(events.at(-1)).toMatchObject({ type: "error", kind: "server", stage: "generate" });
    expect(events.some((e) => e.type === "done")).toBe(false);
    expect(addConversationTurn).not.toHaveBeenCalled();
  });

  it("reports a quota as rate_limit with its stage", async () => {
    pipelineYields([], new MockAskPipelineError("rerank", new MockQuotaExhaustedError("rerank")));
    const events = await readSseEvents(
      await POST(makeRequest({ question: "Quota?" }, { stream: true }))
    );

    expect(events.at(-1)).toMatchObject({
      type: "error",
      kind: "rate_limit",
      stage: "rerank",
      cause: "quota_exhausted",
    });
  });

  it("sends a writer failure as an error event and stores nothing", async () => {
    pipelineYields([
      {
        type: "result",
        result: result({ outcome: "error", errorKind: "timeout", answer: "Sorry." }),
      } as unknown as AskPipelineEvent,
    ]);
    const events = await readSseEvents(
      await POST(makeRequest({ question: "Times out?" }, { stream: true }))
    );

    expect(events.at(-1)).toMatchObject({ type: "error", kind: "timeout", stage: "generate" });
    expect(addConversationTurn).not.toHaveBeenCalled();
  });

  it("runs each stream's own pipeline (a stream cannot be shared)", async () => {
    await Promise.all([
      POST(makeRequest({ question: "Same?" }, { stream: true })).then(readSseEvents),
      POST(makeRequest({ question: "Same?" }, { stream: true })).then(readSseEvents),
    ]);
    expect(runMock).toHaveBeenCalledTimes(2);
  });
});

describe("usage log", () => {
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const trackMock = trackServerEvent as unknown as ReturnType<typeof vi.fn>;
  const logged = () => trackMock.mock.calls.map((call) => [call[1], call[2]]);

  it("logs an answered question once, with how it was answered", async () => {
    await POST(makeRequest({ question: "Who won?" }));
    expect(logged()).toEqual([
      [
        "ask_question",
        expect.objectContaining({
          question: "Who won?",
          outcome: "answered",
          prepared: false,
          citations: 1,
          followUp: false,
          regenerate: false,
        }),
      ],
    ]);
  });

  it("marks a question asked after earlier turns as a follow-up", async () => {
    (getConversationHistory as ReturnType<typeof vi.fn>).mockResolvedValue([
      { question: "Earlier?", answer: "Earlier answer." },
    ]);
    await POST(makeRequest({ question: "And then?", sessionId }));
    expect(logged()[0][1]).toMatchObject({ followUp: true });
  });

  it("does not call a session's first question a follow-up", async () => {
    await POST(makeRequest({ question: "First?", sessionId }));
    expect(logged()[0][1]).toMatchObject({ followUp: false });
  });

  it("logs a budget refusal", async () => {
    (checkDailyBudget as ReturnType<typeof vi.fn>).mockRejectedValue(
      new MockDailyBudgetExceededError(2.1, 2)
    );
    await POST(makeRequest({ question: "Anything?" }));
    expect(logged()).toEqual([["ask_question", expect.objectContaining({ outcome: "budget" })]]);
  });

  it("logs a writer failure as an error with its kind", async () => {
    pipelineYields([
      {
        type: "result",
        result: result({ outcome: "error", errorKind: "timeout", answer: "Sorry." }),
      } as unknown as AskPipelineEvent,
    ]);
    await POST(makeRequest({ question: "Slow?" }));
    expect(logged()).toEqual([
      ["ask_question", expect.objectContaining({ outcome: "error", errorKind: "timeout" })],
    ]);
  });

  it("logs a streamed answer once", async () => {
    const response = await POST(makeRequest({ question: "Streamed?" }, { stream: true }));
    await readSseEvents(response);
    expect(logged()).toEqual([["ask_question", expect.objectContaining({ outcome: "answered" })]]);
  });

  it("logs a stream that fails part way once, as an error", async () => {
    pipelineYields(happyEvents().slice(0, 5), new Error("boom"));
    const response = await POST(makeRequest({ question: "Breaks?" }, { stream: true }));
    await readSseEvents(response);
    expect(logged()).toEqual([["ask_question", expect.objectContaining({ outcome: "error" })]]);
  });
});
