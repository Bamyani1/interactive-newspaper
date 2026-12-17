/**
 * POST /api/ask — "Ask the Archive" RAG endpoint
 *
 * Every question runs the same pipeline (src/lib/ask-pipeline.ts): plan →
 * search per period → rank → write with citations. This route validates,
 * enforces the budget and deadline, keeps conversation history, and turns
 * the pipeline's events into an SSE stream (`?stream=1`) or one JSON reply.
 *
 * Body: { question: string, sessionId?, regenerate?, filters?: { category?, startDate?, endDate? } }
 */

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { QuotaExhaustedError } from "@/src/lib/embeddings";
import { DbTimeoutError } from "@/src/lib/db";
// Imported from db-timeout, not db: db.ts is mocked wholesale in the route
// tests, and the race must be the real one wherever it bounds a real call.
import { runWithDbTimeout } from "@/src/lib/db-timeout";
import { MAX_QUESTION_LENGTH } from "@/src/lib/ask-limits";
import {
  deleteLatestTurn,
  getConversationHistory,
  addConversationTurn,
  newSessionId,
  type ConversationTurn,
} from "@/src/lib/conversation-store";
import type { AskResponse, AskErrorKind, CitationSnapshot } from "@/src/types";
import {
  encodeAskStreamEvent,
  type AskErrorStage,
  type AskStreamEvent,
} from "@/src/lib/ask-stream-events";
import {
  isAbortError,
  isQuotaError,
  kindForQuota,
  retryAfterSecFromQuotaError,
} from "@/src/lib/model-errors";
import { getClientIp } from "@/src/lib/rate-limit";
import {
  checkDailyBudget,
  DailyBudgetExceededError,
  secondsUntilBudgetReset,
} from "@/src/lib/cost-tracker";
import {
  DEDUP_TTL_MS,
  dedupKey,
  freshResponseFromCached,
  getOrExtract,
  inFlightAsk,
  type DedupEntry,
  _clearAskDedupForTests,
  _askDedupInternalsForTests,
} from "@/src/lib/ask-dedup";
import { isRagEvaluationMode } from "@/src/lib/rag-evaluation";
import { RetrievalSignalsUnavailableError } from "@/src/lib/retrieval";
import { AskPipelineError, runAskPipeline, type AskPipelineResult } from "@/src/lib/ask-pipeline";
import { buildCitationSnapshots } from "@/src/lib/citation-snapshot";
import { isValidSessionId } from "@/src/lib/session-id";
import type { EventDetail } from "@/src/lib/analytics/events";
import { trackServerEvent } from "@/src/lib/analytics/record";

export { _clearAskDedupForTests, _askDedupInternalsForTests };

// Vercel function ceiling; must stay above GLOBAL_DEADLINE_MS so the
// platform never kills a request our own deadline machinery would have
// finished or failed gracefully.
export const maxDuration = 60;

const RETRIEVAL_TIMEOUT_MS = 10_000;
const GLOBAL_DEADLINE_MS = 55_000;
const CONVERSATION_HISTORY_TIMEOUT_MS = 2_000;
const PERSIST_TURN_TIMEOUT_MS = 1500;

/**
 * Thrown when the request exceeds the global deadline. The top-level catch
 * converts this to a 504.
 */
class DeadlineExceededError extends Error {
  constructor(public readonly deadlineMs: number) {
    super(`Global deadline exceeded: ${deadlineMs}ms`);
    this.name = "DeadlineExceededError";
  }
}

function newRequestId(): string {
  return randomUUID();
}

/**
 * Await a conversation-turn write but cap total latency so a slow Neon
 * never blocks the user's `done` event. If the timer wins, the write
 * continues in the background — `addConversationTurn` swallows its own
 * errors, so no unhandled rejection. Emitting `done` after this closes
 * the race where a rapid follow-up could arrive before the prior turn
 * landed in history.
 */
async function persistTurnBounded(
  sessionId: string,
  question: string,
  answer: string,
  citedArticleIds: string[],
  citationSnapshots: CitationSnapshot[]
): Promise<void> {
  await Promise.race([
    addConversationTurn(sessionId, question, answer, citedArticleIds, citationSnapshots),
    new Promise<void>((resolve) => setTimeout(resolve, PERSIST_TURN_TIMEOUT_MS)),
  ]);
}

/** Store what the turn rendered: its sources, and snapshots of the cited evidence. */
async function persistResult(
  sessionId: string,
  question: string,
  result: AskPipelineResult
): Promise<void> {
  await persistTurnBounded(
    sessionId,
    question,
    result.answer,
    result.sourceArticles.map((article) => article.id),
    buildCitationSnapshots(result.citations, result.evidence?.articles ?? result.sourceArticles)
  );
}

/**
 * Build a typed error response body. The `kind` discriminator lets the
 * client render friendly per-kind UI copy (countdown for rate_limit /
 * budget; retry CTA for timeout; requestId for server) without
 * sniffing status codes. `error` is kept as a legacy alias for pre-
 * redesign consumers.
 */
function askErrorJson(params: {
  status: number;
  kind: AskErrorKind;
  message: string;
  retryAfterSec?: number;
  requestId?: string;
  stage?: string;
  cause?: string;
  extraHeaders?: Record<string, string>;
}): NextResponse {
  const body: Record<string, unknown> = {
    kind: params.kind,
    message: params.message,
    error: params.message,
  };
  if (params.retryAfterSec !== undefined) {
    body.retryAfterSec = params.retryAfterSec;
  }
  if (params.requestId) body.requestId = params.requestId;
  if (params.stage) body.stage = params.stage;
  if (params.cause) body.cause = params.cause;

  const headers: Record<string, string> = { ...(params.extraHeaders ?? {}) };
  if (params.retryAfterSec !== undefined) {
    headers["Retry-After"] = String(params.retryAfterSec);
  }

  return NextResponse.json(body, { status: params.status, headers });
}

// Test hook: tests set this to a short value so they can exercise the
// global deadline path without waiting 55 real seconds. Null = default.
let _testDeadlineMsOverride: number | null = null;
export function _setGlobalDeadlineForTests(ms: number | null): void {
  _testDeadlineMsOverride = ms;
}

// Test hook: tests set this to a short value so they can exercise the
// retrieval-timeout path in real wall time. Null = default.
let _testRetrievalTimeoutMsOverride: number | null = null;
export function _setRetrievalTimeoutForTests(ms: number | null): void {
  _testRetrievalTimeoutMsOverride = ms;
}

interface AskRequestBody {
  question: string;
  sessionId?: string;
  /**
   * The reader asked for this answer again, or edited the question. The
   * turn named here is the one being replaced: it is dropped from stored
   * history before the new answer is generated, so the model does not
   * see itself answering the same question twice in its own context.
   */
  regenerate?: {
    previousQuestion: string;
  };
  filters?: {
    category?: string;
    startDate?: string;
    endDate?: string;
  };
}

const ASK_CATEGORIES = new Set([
  "Campus News",
  "News",
  "Sports",
  "Arts & Entertainment",
  "Opinion",
]);

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function validateAskContext(body: AskRequestBody): string | null {
  if (body.sessionId !== undefined && !isValidSessionId(body.sessionId)) {
    return "sessionId has an invalid format";
  }
  if (body.regenerate !== undefined) {
    const { regenerate } = body;
    if (typeof regenerate !== "object" || regenerate === null || Array.isArray(regenerate)) {
      return "regenerate must be an object";
    }
    if (
      typeof regenerate.previousQuestion !== "string" ||
      regenerate.previousQuestion.trim().length === 0
    ) {
      return "regenerate.previousQuestion must be a non-empty string";
    }
    // Without a session there is no stored history to correct, so a
    // regenerate flag would silently do nothing.
    if (body.sessionId === undefined) {
      return "regenerate requires sessionId";
    }
  }
  if (body.filters === undefined) return null;
  if (typeof body.filters !== "object" || body.filters === null || Array.isArray(body.filters)) {
    return "filters must be an object";
  }
  const { category, startDate, endDate } = body.filters;
  if (category !== undefined && (typeof category !== "string" || !ASK_CATEGORIES.has(category))) {
    return "filters.category is not supported";
  }
  if (startDate !== undefined && (typeof startDate !== "string" || !isValidIsoDate(startDate))) {
    return "filters.startDate must be a real date in YYYY-MM-DD format";
  }
  if (endDate !== undefined && (typeof endDate !== "string" || !isValidIsoDate(endDate))) {
    return "filters.endDate must be a real date in YYYY-MM-DD format";
  }
  if (startDate && endDate && startDate > endDate) {
    return "filters.startDate must not be after filters.endDate";
  }
  return null;
}

/**
 * HTTP status for a pipeline result with `outcome: "error"`. A quota is
 * worth waiting out, a timeout is worth retrying now, and anything else is
 * a bug — which is exactly the split `kind` already encodes.
 */
function answerErrorStatus(kind: AskErrorKind | undefined): number {
  if (kind === "timeout") return 504;
  if (kind === "rate_limit" || kind === "budget") return 429;
  return 500;
}

const STAGE_FAILURE_MESSAGES: Partial<Record<AskErrorStage, string>> = {
  reformulate: "Failed to understand the question. Please try again.",
  retrieve: "Retrieval failed. Please try again.",
  rerank: "Ranking sources failed. Please try again.",
  generate: "An error occurred during answer generation. Please try again.",
};

interface ClassifiedError {
  status: number;
  kind: AskErrorKind;
  stage: AskErrorStage;
  message: string;
  retryAfterSec?: number;
  cause?: string;
}

/**
 * One reading of a thrown pipeline error for both reply shapes. A quota is
 * worth waiting out, a timeout is worth retrying now, and anything else is
 * a bug the reader can only report: the transcript offers a different
 * affordance for each. A failed search holds both legs' errors, so a quota
 * or timeout on either still reads as one.
 */
function classifyError(err: unknown, deadlineReached: boolean): ClassifiedError {
  const stage: AskErrorStage =
    err instanceof AskPipelineError ? err.stage : deadlineReached ? "deadline" : "unknown";
  const cause = err instanceof AskPipelineError ? err.cause : err;
  const parts =
    cause instanceof RetrievalSignalsUnavailableError
      ? [cause.ftsError, cause.vectorError]
      : [cause];
  const quota = parts.find((part) => part instanceof QuotaExhaustedError || isQuotaError(part));
  if (quota) {
    const retryAfterSec = retryAfterSecFromQuotaError(quota);
    return {
      status: 429,
      kind: kindForQuota(retryAfterSec),
      stage,
      message: "AI quota reached. Please try again later.",
      retryAfterSec,
      cause: "quota_exhausted",
    };
  }
  const timedOut =
    deadlineReached ||
    parts.some(
      (part) =>
        part instanceof DbTimeoutError ||
        part instanceof DeadlineExceededError ||
        isAbortError(part)
    );
  if (timedOut) {
    return {
      status: 504,
      kind: "timeout",
      stage,
      message:
        stage === "retrieve"
          ? "Retrieval took too long. Please try again."
          : "Request took too long. Please try a simpler question.",
    };
  }
  return {
    status: 500,
    kind: "server",
    stage,
    message: STAGE_FAILURE_MESSAGES[stage] ?? "An unexpected error occurred. Please try again.",
  };
}

function logPipelineError(requestId: string, error: ClassifiedError, err: unknown): void {
  const cause = err instanceof AskPipelineError ? err.cause : err;
  console.error(
    JSON.stringify({
      level: error.kind === "server" ? "error" : "warn",
      route: "/api/ask",
      requestId,
      stage: error.stage,
      msg: "ask pipeline failed",
      kind: error.kind,
      err: cause instanceof Error ? cause.message : String(cause),
    })
  );
}

/** The usage-log fields of a finished answer. */
function answerDetail(result: AskPipelineResult): EventDetail {
  return {
    outcome: result.outcome,
    prepared: Boolean(result.prepared),
    mode: result.mode,
    confidence: result.confidence,
    citations: result.citations.length,
  };
}

function pipelineParams(params: {
  question: string;
  filters: AskRequestBody["filters"];
  conversationHistory: ConversationTurn[];
  signal: AbortSignal;
  requestId: string;
  regenerate: boolean;
}) {
  return {
    question: params.question,
    explicitFilters: params.filters ?? {},
    conversationHistory: params.conversationHistory,
    signal: params.signal,
    requestId: params.requestId,
    retrievalTimeoutMs: _testRetrievalTimeoutMsOverride ?? RETRIEVAL_TIMEOUT_MS,
    // A regenerate asks for a different answer, and an evaluation measures the live one.
    allowPrepared: !params.regenerate && !isRagEvaluationMode(),
  };
}

// ── Streaming (SSE) handler ──
// When /api/ask is hit with ?stream=1, the route returns a Server-Sent
// Events stream. Events are typed (src/lib/ask-stream-events.ts, shared
// with the client):
//   - { type: "stage", name, elapsedMs, detail? }  — the step now running
//   - { type: "metadata", question, mode, sourceArticles, meta }
//                                                  — the evidence, as soon as
//                                                  — it is chosen
//   - { type: "delta", text }                      — answer text, citation
//                                                  — markers included
//   - { type: "done", answer, citations, confidence, outcome, sourceArticles,
//       followUpQuestions, meta }                  — the grounded answer and
//                                                  — the sources it cites
//   - { type: "error", kind, stage, message, requestId, retryAfterSec?, cause? }
//
// Errors mid-stream cannot change HTTP status (headers already flushed);
// the client differentiates by the "error" event type. Concurrent-request
// dedup does not apply: a ReadableStream body can't be re-read.
async function handleStreamingAsk(params: {
  question: string;
  body: AskRequestBody;
  requestId: string;
  totalStart: number;
  sessionId: string;
  conversationHistory: ConversationTurn[];
  /**
   * The request's deadline machinery, armed by POST before the body was
   * parsed so the awaits ahead of this call count against the same budget.
   * Ownership passes here: the stream clears the timer when it settles.
   */
  globalController: AbortController;
  deadlineTimer: ReturnType<typeof setTimeout>;
  /** Records the question in the usage log, once. */
  logAsk: (detail: EventDetail) => void;
}): Promise<NextResponse> {
  const { question, body, requestId, totalStart, sessionId, globalController, deadlineTimer } =
    params;
  const { logAsk } = params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: AskStreamEvent): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(encodeAskStreamEvent(event)));
        } catch {
          // Consumer disconnected mid-write — swallow.
        }
      };
      const elapsedMs = () => Date.now() - totalStart;

      try {
        let result: AskPipelineResult | undefined;
        for await (const event of runAskPipeline(
          pipelineParams({
            question,
            filters: body.filters,
            conversationHistory: params.conversationHistory,
            signal: globalController.signal,
            requestId,
            regenerate: Boolean(body.regenerate),
          })
        )) {
          if (event.type === "stage") {
            send({ type: "stage", name: event.name, elapsedMs: elapsedMs(), detail: event.detail });
          } else if (event.type === "sources") {
            send({
              type: "metadata",
              question,
              mode: event.mode,
              requestId,
              sourceArticles: event.sourceArticles,
              meta: event.meta,
            });
          } else if (event.type === "delta") {
            send(event);
          } else {
            result = event.result;
          }
        }
        if (!result) throw new Error("pipeline ended without a result");

        // A canned apology is not an answer. Report it as an error and, above
        // all, do not persist it: stored, it came back as conversation history
        // and the next prompt showed the model apologising for a failure it
        // never made.
        if (result.outcome === "error") {
          logAsk({ outcome: "error", errorKind: result.errorKind ?? "server" });
          send({
            type: "error",
            kind: result.errorKind ?? "server",
            stage: "generate",
            message: result.answer,
            requestId,
          });
          return;
        }

        await persistResult(sessionId, question, result);
        logAsk(answerDetail(result));
        send({
          type: "done",
          answer: result.answer,
          citations: result.citations,
          confidence: result.confidence,
          outcome: result.outcome,
          sessionId,
          requestId,
          sourceArticles: result.sourceArticles,
          followUpQuestions: result.followUps,
          meta: { ...result.meta, totalTimeMs: elapsedMs() },
        });
      } catch (err) {
        const error = classifyError(err, globalController.signal.aborted);
        logPipelineError(requestId, error, err);
        logAsk({ outcome: "error", errorKind: error.kind });
        send({
          type: "error",
          kind: error.kind,
          stage: error.stage,
          message: error.message,
          requestId,
          ...(error.retryAfterSec !== undefined ? { retryAfterSec: error.retryAfterSec } : {}),
          ...(error.cause ? { cause: error.cause } : {}),
        });
      } finally {
        closed = true;
        clearTimeout(deadlineTimer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      // Client disconnected — abort the pipeline and clean up.
      logAsk({ outcome: "cancelled" });
      globalController.abort();
      clearTimeout(deadlineTimer);
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      // Nginx/CDN hint: disable proxy buffering so events arrive in real time.
      "X-Accel-Buffering": "no",
    },
  });
}

/** Reads conversation history, bounded: a slow Neon costs a follow-up its context, not its answer. */
async function readHistory(sessionId: string | undefined, requestId: string) {
  if (!sessionId) return [];
  return runWithDbTimeout(
    "getConversationHistory",
    () => getConversationHistory(sessionId),
    CONVERSATION_HISTORY_TIMEOUT_MS
  ).catch((err) => {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId,
        stage: "session",
        msg: "history read exceeded its budget; answering without context",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    return [];
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const totalStart = Date.now();
  const requestId = newRequestId();
  const deadlineMs = _testDeadlineMsOverride ?? GLOBAL_DEADLINE_MS;

  // Rate limiting lives in middleware.ts (the `mw-ask` bucket, 10/min per IP)
  // — not here. A second bucket in this route meant two Neon writes per
  // question. The IP is still needed as the dedup key below.
  const ip = getClientIp(request);

  // ── Global deadline ──
  // Armed before the body is parsed so every await on the request path counts
  // against it: when it was armed after the budget check instead, a slow
  // pre-pipeline await bought the pipeline a fresh `deadlineMs` on top of time
  // already spent, past Vercel's own maxDuration. The AbortController lets
  // signal-aware libs cancel their in-flight fetches; the Promise.race below
  // returns even if those libs ignore the signal.
  const globalController = new AbortController();
  let rejectDeadline!: (error: DeadlineExceededError) => void;
  const deadlinePromise = new Promise<NextResponse>((_, reject) => {
    rejectDeadline = reject;
  });
  const globalTimer = setTimeout(() => {
    globalController.abort();
    rejectDeadline(new DeadlineExceededError(deadlineMs));
  }, deadlineMs);
  // Nothing awaits the deadline until the race below, and an early return
  // never awaits it at all — this no-op handler keeps a fired deadline from
  // surfacing as an unhandled rejection. Promise.race still observes it.
  deadlinePromise.catch(() => {});
  // Every early return happens before the race that clears the timer, so
  // route them through here: a 400 must not leave a timer armed for a minute.
  const bail = (params: Parameters<typeof askErrorJson>[0]): NextResponse => {
    clearTimeout(globalTimer);
    return askErrorJson(params);
  };

  // ── Parse + validate body ──
  let body: AskRequestBody;
  try {
    body = (await request.json()) as AskRequestBody;
  } catch {
    return bail({
      status: 400,
      kind: "bad_request",
      message: "Invalid JSON body",
    });
  }

  if (!body.question || typeof body.question !== "string") {
    return bail({
      status: 400,
      kind: "bad_request",
      message: "Missing required field: question",
    });
  }
  const question = body.question.trim();
  if (question.length === 0) {
    return bail({
      status: 400,
      kind: "bad_request",
      message: "Question cannot be empty",
    });
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return bail({
      status: 400,
      kind: "bad_request",
      message: `Question too long (${question.length} chars). Maximum is ${MAX_QUESTION_LENGTH}.`,
    });
  }
  const contextValidationError = validateAskContext(body);
  if (contextValidationError) {
    return bail({
      status: 400,
      kind: "bad_request",
      message: contextValidationError,
    });
  }

  // ── Daily budget, alongside the history read ──
  // Both are reads, so they run together. A regenerate first deletes the
  // turn it replaces, which must wait for the budget: refused, the reader
  // keeps the answer they had.
  const sessionId = body.sessionId ?? newSessionId();
  // Usage log (site_events): one row per question, whatever its outcome.
  let askLogged = false;
  let priorTurns = 0;
  const logAsk = (detail: EventDetail): void => {
    if (askLogged || isRagEvaluationMode()) return;
    askLogged = true;
    trackServerEvent(request, "ask_question", {
      question,
      requestId,
      ms: Date.now() - totalStart,
      followUp: priorTurns > 0,
      regenerate: Boolean(body.regenerate),
      ...detail,
    });
  };
  const historyPromise =
    body.regenerate && body.sessionId
      ? undefined
      : readHistory(body.sessionId, requestId);
  try {
    await checkDailyBudget();
  } catch (err) {
    if (err instanceof DailyBudgetExceededError) {
      const evaluationBudget = err.scope === "evaluation_run";
      console.warn(
        JSON.stringify({
          level: "warn",
          route: "/api/ask",
          requestId,
          stage: "budget",
          msg: evaluationBudget ? "evaluation run budget exceeded" : "daily budget exceeded",
          spentUsd: err.spentUsd,
          budgetUsd: err.budgetUsd,
        })
      );
      logAsk({ outcome: "budget" });
      return bail({
        status: 429,
        kind: "budget",
        message: evaluationBudget
          ? "Evaluation spending cap reached. Start a separately approved run to continue."
          : "Daily AI budget reached. Please try again tomorrow.",
        // Until the counter actually rolls over, not a flat hour — the
        // refusal says "tomorrow", so the countdown beside it has to
        // agree or it invites a retry that is certain to fail.
        retryAfterSec: evaluationBudget ? undefined : secondsUntilBudgetReset(),
        cause: evaluationBudget ? "evaluation_budget_reached" : "daily_budget_reached",
        stage: "budget",
        requestId,
      });
    }
    clearTimeout(globalTimer);
    throw err;
  }

  // ── Session handling ──
  // Drop the superseded turn before reading history, never after: the
  // replacement answer would otherwise be generated with the answer it
  // replaces still in context. Validation guarantees a sessionId here.
  let conversationHistory: ConversationTurn[];
  if (historyPromise) {
    conversationHistory = await historyPromise;
  } else {
    await deleteLatestTurn(body.sessionId!, body.regenerate!.previousQuestion);
    conversationHistory = await readHistory(body.sessionId, requestId);
  }
  priorTurns = conversationHistory.length;

  const url = new URL(request.url);
  if (url.searchParams.get("stream") === "1") {
    return handleStreamingAsk({
      question,
      body,
      requestId,
      totalStart,
      sessionId,
      conversationHistory,
      globalController,
      deadlineTimer: globalTimer,
      logAsk,
    });
  }

  // ── Concurrent request dedup ──
  // If an identical (ip, question, filters) request is already in
  // flight, piggyback on it instead of running the full pipeline again.
  // Falls through (runs our own) if the in-flight one rejects.
  const evaluationMode = isRagEvaluationMode();
  const dedupId = dedupKey(ip, question, body.filters, sessionId);
  const existingEntry = evaluationMode ? undefined : inFlightAsk.get(dedupId);
  if (existingEntry) {
    try {
      const data = await getOrExtract(existingEntry);
      clearTimeout(globalTimer);
      return freshResponseFromCached(data);
    } catch {
      // Existing pipeline rejected; fall through.
    }
  }

  const pipelinePromise = (async (): Promise<NextResponse> => {
    let result: AskPipelineResult | undefined;
    for await (const event of runAskPipeline(
      pipelineParams({
        question,
        filters: body.filters,
        conversationHistory,
        signal: globalController.signal,
        requestId,
        regenerate: Boolean(body.regenerate),
      })
    )) {
      if (event.type === "result") result = event.result;
    }
    if (!result) throw new Error("pipeline ended without a result");

    // A canned apology is not an answer: return it typed, and never store it
    // as history for the next turn's prompt to read back.
    if (result.outcome === "error") {
      logAsk({ outcome: "error", errorKind: result.errorKind ?? "server" });
      return askErrorJson({
        status: answerErrorStatus(result.errorKind),
        kind: result.errorKind ?? "server",
        message: result.answer,
        stage: "generate",
        requestId,
      });
    }

    await persistResult(sessionId, question, result);
    logAsk(answerDetail(result));
    const response: AskResponse = {
      question,
      answer: result.answer,
      citations: result.citations,
      confidence: result.confidence,
      mode: result.mode,
      requestId,
      sessionId,
      sourceArticles: result.sourceArticles,
      followUpQuestions: result.followUps,
      meta: { ...result.meta, totalTimeMs: Date.now() - totalStart },
    };
    return NextResponse.json(response);
  })();

  // Register the in-flight pipeline promise in the dedup map BEFORE the
  // race so concurrent duplicate requests that arrive after this point
  // can find it. The entry stores the racing promise so dedup hits get
  // the same deadline behavior as the original.
  const racePromise = Promise.race([pipelinePromise, deadlinePromise]);
  const dedupEntry: DedupEntry = { promise: racePromise };
  if (!evaluationMode) inFlightAsk.set(dedupId, dedupEntry);

  try {
    return await racePromise;
  } catch (err) {
    const error = classifyError(
      err,
      err instanceof DeadlineExceededError || globalController.signal.aborted
    );
    logPipelineError(requestId, error, err);
    logAsk({ outcome: "error", errorKind: error.kind });
    return askErrorJson({
      status: error.status,
      kind: error.kind,
      message: error.message,
      retryAfterSec: error.retryAfterSec,
      cause: error.cause,
      stage: error.stage,
      requestId,
    });
  } finally {
    clearTimeout(globalTimer);
    // Auto-evict after TTL so a long-completed entry doesn't pin
    // memory. We don't delete immediately because slow concurrent
    // dups still need a window to read the cached body.
    if (!evaluationMode) {
      setTimeout(() => {
        if (inFlightAsk.get(dedupId) === dedupEntry) {
          inFlightAsk.delete(dedupId);
        }
      }, DEDUP_TTL_MS);
    }
  }
}
