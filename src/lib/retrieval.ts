import { fuseArticleResults, queryArticlesByEmbedding, searchArticlesForRag } from "@/src/lib/db";
import type { RetrievedArticle } from "@/src/lib/db";
import type { RetrievalMethod } from "@/src/lib/db";
import { embedQuery } from "@/src/lib/embeddings";
import { getRagRetrievalConfig } from "@/src/lib/rag-index-config";
import { loadServingPointer } from "@/src/lib/rag-serving-pointer";

export interface RetrievalFilters {
  category?: string;
  startDate?: string;
  endDate?: string;
}

export interface CandidateRetrievalResult {
  articles: RetrievedArticle[];
  method: RetrievalMethod;
  retrievalTimeMs: number;
  rawFts: RetrievedArticle[];
  rawVector: RetrievedArticle[];
  signals: {
    fts: { status: "success" | "failed"; count: number; error?: string };
    vector: { status: "success" | "failed"; count: number; error?: string };
  };
  identity: ReturnType<typeof getRagRetrievalConfig>;
}

export class RetrievalSignalsUnavailableError extends Error {
  constructor(
    public readonly ftsError: unknown,
    public readonly vectorError: unknown
  ) {
    super("Both full-text and vector retrieval signals failed.");
    this.name = "RetrievalSignalsUnavailableError";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type ArticleOutcome = PromiseSettledResult<RetrievedArticle[]>;

function combineSignalOutcomes(
  ftsOutcome: ArticleOutcome,
  vectorOutcome: ArticleOutcome,
  params: { limit: number; vectorWeight: number }
): {
  articles: RetrievedArticle[];
  method: RetrievalMethod;
  rawFts: RetrievedArticle[];
  rawVector: RetrievedArticle[];
  signals: CandidateRetrievalResult["signals"];
} {
  const rawFts = ftsOutcome.status === "fulfilled" ? ftsOutcome.value : [];
  const rawVector = vectorOutcome.status === "fulfilled" ? vectorOutcome.value : [];
  const bothSucceeded = ftsOutcome.status === "fulfilled" && vectorOutcome.status === "fulfilled";
  const articles = bothSucceeded
    ? fuseArticleResults(rawVector, rawFts, params)
    : (ftsOutcome.status === "fulfilled" ? rawFts : rawVector).slice(0, params.limit);
  // Both signals succeeding with zero rows is "none", not "hybrid": nothing
  // was fused because nothing was found, and the client renders a distinct
  // no-matching-articles state off this value.
  const method: RetrievalMethod = bothSucceeded
    ? rawVector.length > 0 && rawFts.length > 0
      ? "hybrid"
      : rawVector.length > 0
        ? "vector"
        : rawFts.length > 0
          ? "fts"
          : "none"
    : ftsOutcome.status === "fulfilled"
      ? "fts"
      : vectorOutcome.status === "fulfilled"
        ? "vector"
        : "none";
  return {
    articles,
    method,
    rawFts,
    rawVector,
    signals: {
      fts:
        ftsOutcome.status === "fulfilled"
          ? { status: "success", count: rawFts.length }
          : {
              status: "failed",
              count: 0,
              error: errorMessage(ftsOutcome.reason),
            },
      vector:
        vectorOutcome.status === "fulfilled"
          ? { status: "success", count: rawVector.length }
          : {
              status: "failed",
              count: 0,
              error: errorMessage(vectorOutcome.reason),
            },
    },
  };
}

export async function retrieveCandidates(params: {
  embeddingQuery: string;
  ftsQuery: string;
  filters?: RetrievalFilters;
  limit: number;
  vectorWeight: number;
  onlyWithImages: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  requestId?: string;
  /** One query embedding shared by every period searched with the same query. */
  queryEmbedding?: Promise<number[]>;
}): Promise<CandidateRetrievalResult> {
  const started = Date.now();
  await loadServingPointer();
  const identity = getRagRetrievalConfig();
  // Month-stratified vector selection for wide date ranges (>= ~3
  // months): survey questions need coverage across the range, not the
  // similarity-densest fortnight. Narrow ranges keep pure similarity.
  const startDate = params.filters?.startDate ?? null;
  const endDate = params.filters?.endDate ?? null;
  const rangeDays =
    startDate && endDate ? (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 : 0;
  const searchOptions = {
    limit: params.limit,
    category: params.filters?.category ?? null,
    startDate,
    endDate,
    onlyWithImages: params.onlyWithImages,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
    temporalStratify: rangeDays >= 90,
  };

  // A photo search reads image vectors, a different model's space.
  const embeddingPromise =
    params.queryEmbedding ??
    embedQuery(params.embeddingQuery, {
      signal: params.signal,
      requestId: params.requestId,
      kind: params.onlyWithImages ? "image" : "text",
    });
  const servedFtsPromise = searchArticlesForRag(params.ftsQuery, {
    ...searchOptions,
    category: searchOptions.category ?? undefined,
    startDate: searchOptions.startDate ?? undefined,
    endDate: searchOptions.endDate ?? undefined,
  });
  const servedVectorPromise = embeddingPromise.then((embedding) =>
    queryArticlesByEmbedding(embedding, searchOptions)
  );

  // Start lexical retrieval immediately. Query embedding and vector SQL form
  // a separate branch, so an embedding/API failure can never prevent FTS.
  const [ftsOutcome, vectorOutcome] = await Promise.allSettled([
    servedFtsPromise,
    servedVectorPromise,
  ]);
  const combined = combineSignalOutcomes(ftsOutcome, vectorOutcome, {
    limit: params.limit,
    vectorWeight: params.vectorWeight,
  });
  if (ftsOutcome.status === "rejected") {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId: params.requestId,
        stage: "retrieve",
        signal: "fts",
        msg: "full-text retrieval failed; continuing with vector signal",
        err: errorMessage(ftsOutcome.reason),
      })
    );
  }
  if (vectorOutcome.status === "rejected") {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId: params.requestId,
        stage: "retrieve",
        signal: "vector",
        msg: "embedding/vector retrieval failed; continuing with full-text signal",
        err: errorMessage(vectorOutcome.reason),
      })
    );
  }
  if (ftsOutcome.status === "rejected" && vectorOutcome.status === "rejected") {
    throw new RetrievalSignalsUnavailableError(ftsOutcome.reason, vectorOutcome.reason);
  }

  // A vector query that SUCCEEDS with zero rows while full-text returned
  // rows is the signature of a serving filter that matches nothing — the
  // corpus is plainly searchable, only the vector leg is dark. Nothing
  // downstream can tell this apart from a genuinely unanswerable question,
  // so it has to be said out loud here, with the literal filter that ran.
  if (
    vectorOutcome.status === "fulfilled" &&
    combined.rawVector.length === 0 &&
    combined.rawFts.length > 0
  ) {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId: params.requestId,
        stage: "retrieve",
        signal: "vector",
        msg: "vector signal returned 0 rows while full-text returned rows; run npm run rag:health",
        servedTable: "article_chunks",
        vectorFilter: {
          indexBuildId: identity.activeIndexBuildId,
          embeddingModel: identity.embeddingModel,
          embeddingInputVersion: identity.textEmbeddingInputVersion,
        },
      })
    );
  }

  // eslint-disable-next-line no-console -- structured retrieval telemetry
  console.info(
    JSON.stringify({
      level: "info",
      route: "/api/ask",
      requestId: params.requestId,
      stage: "retrieve",
      msg: "retrieval completed",
      corpusVersion: identity.corpusVersion,
      indexBuildId: identity.activeIndexBuildId,
      pipelineVersion: identity.pipelineVersion,
      // Read from rag-model-config, i.e. what this deployment is
      // CONFIGURED to serve. Neither field is evidence about what the
      // served table actually holds — npm run rag:health checks that.
      configuredEmbeddingModel: identity.embeddingModel,
      configuredTextEmbeddingInputVersion: identity.textEmbeddingInputVersion,
      method: combined.method,
      ftsCandidates: combined.rawFts.length,
      vectorCandidates: combined.rawVector.length,
      fusedCandidates: combined.articles.length,
      deduplicatedCandidates: Math.max(
        0,
        combined.rawFts.length + combined.rawVector.length - combined.articles.length
      ),
    })
  );

  return {
    articles: combined.articles,
    method: combined.method,
    retrievalTimeMs: Date.now() - started,
    rawFts: combined.rawFts,
    rawVector: combined.rawVector,
    signals: combined.signals,
    identity,
  };
}

/**
 * How many fused candidates the reranker gets to choose from.
 *
 * The vector leg saturates: on a typical question full-text returns 2-4
 * rows while vector returns exactly `limit`, so this number is a binding
 * constraint on what the judge ever sees, not a ceiling it rarely reaches.
 * Widening it is close to free — the reranker's prompt is held to a fixed
 * character budget regardless of how many candidates arrive, and the extra
 * cost is one larger SQL result.
 *
 * Visual mode keeps a wider pool because it also keeps 15 after ranking,
 * for the gallery, against 6 for a text answer.
 */
export function candidateLimitFor(mode: "text" | "visual"): number {
  return mode === "visual" ? 50 : 40;
}

/**
 * How many ranked sources the answer generator is given — and therefore
 * the most a reader can ever be shown for one question.
 *
 * Distinct from the candidate pool above: that is how much the judge gets
 * to choose from, this is how much survives into the answer.
 *
 * Text was 6, on the finding that answer F1 peaks near 3-6 kept sources
 * and declines as distractors accumulate. That finding was made when the
 * judge chose from 20 candidates and silently discarded one verdict in
 * six, so ranks 7-12 really were mostly distractors. With a 40-candidate
 * pool and the judge's verdicts no longer being thrown away, they are
 * not. Measured against the frozen golden catalog:
 *
 *   6  sources: 60.9% source recall, 5/6 questions surfacing a known
 *               good source, 3.09 citations, 3 high-confidence answers
 *   12 sources: 78.3% recall, 6/6 questions, 4.18 citations, 3 high
 *   18 sources: 82.6% recall, 6/6 questions, 4.09 citations, 1 high
 *
 * 18 is where the original warning reasserts itself: recall still creeps
 * up, but confidence collapses as the tail dilutes the evidence. 12 takes
 * the recall and keeps the grounding, for +1.9s and no answer bloat
 * (mean answer 1,330 -> 1,394 chars).
 *
 * Visual stays at 15: that band is gated by the holdout eval, and the
 * gallery was never the complaint.
 */
export function answerSourceLimitFor(mode: "text" | "visual"): number {
  return mode === "visual" ? 15 : 12;
}
