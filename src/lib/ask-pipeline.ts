/**
 * Ask pipeline: one path for every question.
 *
 *   plan (Haiku) ──┐                       ┌─ follow-ups (Haiku) ─┐
 *   raw-question ──┴─ search per period ─ rank ─ write (citations) ┴─ result
 *   search (speculative)
 *
 * A generator of progress events, so the streaming route forwards them as
 * they happen and the JSON route simply collects them. Thrown errors carry
 * the stage that failed (AskPipelineError); an answer that failed to write
 * comes back as a result with `outcome: "error"`.
 */

import {
  fetchYearDigest,
  queryArchiveCoverage,
  runWithDbTimeout,
  type RetrievalMethod,
} from "@/src/lib/db";
import { fetchArticleFacts } from "@/src/lib/article-facts";
import { embedQuery } from "@/src/lib/embeddings";
import {
  collectCandidates,
  gatherEditionEvidence,
  gatherFrontPageEvidence,
  rankEvidence,
  type EvidenceArticle,
  type EvidenceSet,
  type SearchParams,
} from "@/src/lib/evidence";
import {
  answerConfidence,
  generateFollowUps,
  noEvidenceAnswer,
  writeAnswerStream,
  type Confidence,
  type ReviewSummary,
  type WriterProfile,
} from "@/src/lib/answer-writer";
import {
  fallbackFtsQuery,
  reformulateQuery,
  type CoverageIntent,
  type ReformulatedQuery,
} from "@/src/lib/query-reformulator";
import { retrieveCandidates, type RetrievalFilters } from "@/src/lib/retrieval";
import { formatHistoryForPrompt, type ConversationTurn } from "@/src/lib/conversation-store";
import { getRagRetrievalConfig } from "@/src/lib/rag-index-config";
import { loadServingPointer } from "@/src/lib/rag-serving-pointer";
import type { ArchiveCoverage } from "@/src/lib/rag-coverage";
import { findPreparedAnswer, preparedAnswerChunks } from "@/src/lib/prepared-answers";
import { cleanByline } from "@/src/lib/byline";
import type {
  AskErrorStage,
  AskMeta,
  AskSourceArticle,
  AskStage,
} from "@/src/lib/ask-stream-events";
import type { AnswerOutcome, AskErrorKind, Citation } from "@/src/types";

const YEAR_DIGEST_TIMEOUT_MS = 3_000;
const SPECULATIVE_LIMIT = 30;
const SNIPPET_CHARS = 300;

/** A failure in one named step, so the route can say which. */
export class AskPipelineError extends Error {
  constructor(
    public readonly stage: AskErrorStage,
    public readonly cause: unknown
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "AskPipelineError";
  }
}

export type PipelineMeta = Omit<AskMeta, "totalTimeMs">;

export interface AskPipelineResult {
  answer: string;
  citations: Citation[];
  confidence: Confidence;
  outcome: AnswerOutcome;
  errorKind?: AskErrorKind;
  mode: "text" | "visual";
  /** Cited articles in first-citation order, then owners of embedded images. */
  sourceArticles: AskSourceArticle[];
  followUps: string[];
  meta: PipelineMeta;
  /** For the eval runner: what was planned and read. */
  plan?: ReformulatedQuery;
  evidence?: EvidenceSet;
  prepared?: boolean;
}

export type AskPipelineEvent =
  | { type: "stage"; name: AskStage; detail?: string }
  | {
      type: "sources";
      mode: "text" | "visual";
      sourceArticles: AskSourceArticle[];
      meta: Partial<PipelineMeta>;
    }
  | { type: "delta"; text: string }
  | { type: "result"; result: AskPipelineResult };

export interface AskPipelineParams {
  question: string;
  /** Filters the reader set in the page; authoritative over anything inferred. */
  explicitFilters: RetrievalFilters;
  conversationHistory: ConversationTurn[];
  signal: AbortSignal;
  requestId: string;
  retrievalTimeoutMs: number;
  /** Serve a prepared answer when the question is one, word for word. */
  allowPrepared: boolean;
  /** The eval runner compares writers without restarting the server. */
  writerProfile?: WriterProfile;
}

// ─── Helpers ─────────────────────────────────────────────────────

/** Explicit filter dates win whole; half an explicit range is never mixed with an inferred one. */
export function resolveRetrievalFilters(
  explicit: RetrievalFilters | undefined,
  inferred: { startDate?: string; endDate?: string }
): RetrievalFilters {
  const requested = explicit ?? {};
  const hasExplicitDates = Boolean(requested.startDate || requested.endDate);
  return {
    ...requested,
    startDate: hasExplicitDates ? requested.startDate : inferred.startDate,
    endDate: hasExplicitDates ? requested.endDate : inferred.endDate,
  };
}

const LOOKUP_SPILLOVER_MONTHS = 4;
const LOOKBACK_MONTHS = 3;

/**
 * A lookup's stated year also covers the next four months: an early-January
 * issue often reports the year before ("Fleming's work in 1956" ran
 * 1957-01-09), and replies follow into spring (the 1985 Le Bijou editor
 * answered critics on 1986-02-07). It also covers the three months before,
 * for advance coverage (the spring-1984 English retirements ran 1983-11-10).
 * A broad question about one year gets the same look-back. Surveys of a year,
 * answers that report archive counts and spans searched decade by decade keep
 * the stated years.
 */
export function plannedSearchWindow(plan: ReformulatedQuery): {
  startDate?: string;
  endDate?: string;
} {
  const { startDate, endDate } = plan;
  const lookup = plan.questionType === "lookup";
  const oneYearBroad =
    plan.questionType === "broad" &&
    plan.coverageIntent === "none" &&
    !plan.periods?.length &&
    startDate?.slice(0, 4) === endDate?.slice(0, 4);
  let start = startDate;
  if (startDate && endDate && (lookup || oneYearBroad)) {
    const [year, month, day] = startDate.split("-").map(Number);
    start = new Date(Date.UTC(year, month - 1 - LOOKBACK_MONTHS, day)).toISOString().slice(0, 10);
  }
  if (!lookup || !endDate) return { startDate: start, endDate };
  const [year, month] = endDate.split("-").map(Number);
  // Day 0 of the month after: the last day of the fourth month after the end.
  const end = new Date(Date.UTC(year, month + LOOKUP_SPILLOVER_MONTHS, 0));
  return { startDate: start, endDate: end.toISOString().slice(0, 10) };
}

/** A comparison's periods come from the question, so explicit filter dates void them. */
function comparisonPeriods(
  explicit: RetrievalFilters | undefined,
  plan: ReformulatedQuery
): ReadonlyArray<{ startDate: string; endDate: string }> | undefined {
  return explicit?.startDate || explicit?.endDate ? undefined : plan.periods;
}

function judgeQuery(question: string, history: ConversationTurn[]): string {
  const previous = history.at(-1)?.question?.trim();
  return previous ? `${question}\n(Follow-up to the earlier question: ${previous})` : question;
}

export function retrievalIdentityMetadata(identity = getRagRetrievalConfig()) {
  return {
    corpusVersion: identity.corpusVersion,
    indexBuildId: identity.activeIndexBuildId,
    pipelineVersion: identity.pipelineVersion,
    embeddingModel: identity.embeddingModel,
    textEmbeddingInputVersion: identity.textEmbeddingInputVersion,
    imageEmbeddingInputVersion: identity.imageEmbeddingInputVersion,
    retrievalTarget: identity.mode,
  };
}

export function coverageMetadata(coverage?: ArchiveCoverage) {
  return coverage
    ? {
        coverage: {
          intent: coverage.intent,
          editionCount: coverage.editionCount,
          articleCount: coverage.articleCount,
          earliestEditionDate: coverage.earliestEditionDate,
          latestEditionDate: coverage.latestEditionDate,
          requestedStartDate: coverage.requestedStartDate,
          requestedEndDate: coverage.requestedEndDate,
          category: coverage.category,
          periods: coverage.periods,
        },
      }
    : {};
}

/**
 * Archive scope for the coverage note above the answer: for absence, count
 * and exhaustive questions, and for comparisons of separate periods. Never
 * fails the request; a failed count just means no note.
 */
async function resolveArchiveCoverage(params: {
  intent: CoverageIntent;
  filters: RetrievalFilters;
  periods?: ReadonlyArray<{ startDate: string; endDate: string }>;
  signal: AbortSignal;
  requestId: string;
}): Promise<ArchiveCoverage | undefined> {
  const { intent, filters, signal, requestId } = params;
  const compared = params.periods && params.periods.length >= 2 ? params.periods : undefined;
  if (!compared && intent === "none") return undefined;
  try {
    const identity = getRagRetrievalConfig();
    const [stats, periodStats] = await Promise.all([
      queryArchiveCoverage({ ...filters, signal }),
      compared
        ? Promise.all(
            compared.map((p) =>
              queryArchiveCoverage({
                category: filters.category,
                startDate: p.startDate,
                endDate: p.endDate,
                signal,
              })
            )
          )
        : undefined,
    ]);
    let yearDigest: string | undefined;
    const year = filters.startDate?.slice(0, 4);
    if (intent === "exhaustive" && year && year === filters.endDate?.slice(0, 4)) {
      yearDigest =
        (await runWithDbTimeout(
          "fetchYearDigest",
          () => fetchYearDigest(Number(year), signal),
          YEAR_DIGEST_TIMEOUT_MS
        ).catch(() => null)) ?? undefined;
    }
    return {
      intent: intent !== "none" ? intent : "comparison",
      ...stats,
      requestedStartDate: filters.startDate,
      requestedEndDate: filters.endDate,
      category: filters.category,
      corpusVersion: identity.corpusVersion,
      yearDigest,
      ...(compared && periodStats
        ? {
            periods: compared.map((p, i) => ({
              startDate: p.startDate,
              endDate: p.endDate,
              editionCount: periodStats[i].editionCount,
              articleCount: periodStats[i].articleCount,
            })),
          }
        : {}),
    };
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId,
        stage: "coverage",
        msg: "archive coverage query failed; continuing without coverage",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    return undefined;
  }
}

export function toSourceArticle(article: EvidenceArticle): AskSourceArticle {
  const body = article.bodyPlain || "";
  return {
    id: article.id,
    contentRevisionId: article.contentRevisionId,
    headline: article.headline,
    editionDate: article.editionDate,
    category: article.category,
    summary: article.summary,
    byline: cleanByline(article.byline),
    bodySnippet: body.slice(0, SNIPPET_CHARS) + (body.length > SNIPPET_CHARS ? "…" : ""),
    distance: article.distance !== null ? Number(article.distance.toFixed(4)) : null,
    imageUrls: article.imageUrls,
    imageCaptions: article.imageCaptions,
  };
}

const IMAGE_EMBED_RE = /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

/** Space and %20 flip between the writer and the parser; compare every form. */
function urlVariants(url: string): string[] {
  const out = new Set<string>([url, url.replace(/ /g, "%20")]);
  try {
    out.add(decodeURI(url));
  } catch {
    // Malformed escape: the raw forms above still match.
  }
  return [...out];
}

/** Cited articles first, then the owners of images the answer embeds without citing. */
export function answerSources(
  answer: string,
  citations: Citation[],
  articles: EvidenceArticle[]
): EvidenceArticle[] {
  const byId = new Map(articles.map((a) => [a.id, a]));
  const chosen = new Map<string, EvidenceArticle>();
  for (const citation of citations) {
    const article = byId.get(citation.articleId);
    if (article) chosen.set(article.id, article);
  }
  const embedded = new Set<string>();
  for (const match of answer.matchAll(IMAGE_EMBED_RE)) {
    urlVariants(match[1]).forEach((variant) => embedded.add(variant));
  }
  if (embedded.size > 0) {
    for (const article of articles) {
      if (chosen.has(article.id)) continue;
      if (article.imageUrls.some((url) => urlVariants(url).some((v) => embedded.has(v)))) {
        chosen.set(article.id, article);
      }
    }
  }
  return [...chosen.values()];
}

function stageDetailFor(evidence: { periods: { label: string }[] }): string | undefined {
  const periods = evidence.periods;
  if (periods.length < 2) return undefined;
  return `${periods[0].label} to ${periods[periods.length - 1].label}`;
}

// ─── Pipeline ────────────────────────────────────────────────────

export interface GatheredEvidence {
  plan: ReformulatedQuery;
  filters: RetrievalFilters;
  coverage?: ArchiveCoverage;
  evidence: EvidenceSet;
}

/**
 * Plan the question and gather its evidence, announcing each step. Shared by
 * the live pipeline and the offline prepared-answers script, so a prepared
 * answer reads exactly what a live one would.
 */
export async function* gatherEvidenceForQuestion(
  params: Omit<AskPipelineParams, "allowPrepared" | "writerProfile">
): AsyncGenerator<AskPipelineEvent, GatheredEvidence, void> {
  const { question, conversationHistory: history, signal, requestId } = params;
  yield { type: "stage", name: "reformulate" };

  // ── Plan, with a search on the reader's own words running alongside ──
  // A follow-up's words alone ("which of those…") search for nothing useful.
  await loadServingPointer();
  const rawEmbedding =
    history.length === 0 ? embedQuery(question, { signal, requestId, kind: "text" }) : undefined;
  rawEmbedding?.catch(() => {});
  const speculative = rawEmbedding
    ? retrieveCandidates({
        embeddingQuery: question,
        ftsQuery: fallbackFtsQuery(question),
        filters: params.explicitFilters,
        limit: SPECULATIVE_LIMIT,
        vectorWeight: 0.6,
        onlyWithImages: false,
        timeoutMs: params.retrievalTimeoutMs,
        signal,
        requestId,
        queryEmbedding: rawEmbedding,
      }).catch(() => null)
    : undefined;

  let plan: ReformulatedQuery;
  try {
    plan = await reformulateQuery(question, { signal, requestId, conversationHistory: history });
  } catch (err) {
    throw new AskPipelineError("reformulate", err);
  }
  const filters = resolveRetrievalFilters(params.explicitFilters, plannedSearchWindow(plan));
  const visual = plan.mode === "visual";
  const coveragePromise = resolveArchiveCoverage({
    intent: plan.coverageIntent,
    filters,
    periods: comparisonPeriods(params.explicitFilters, plan),
    signal,
    requestId,
  });

  // ── Evidence ──
  const searchParams: SearchParams = {
    question,
    judgeQuery: judgeQuery(question, history),
    plan,
    filters,
    speculative,
    rawEmbedding,
    timeoutMs: params.retrievalTimeoutMs,
    signal,
    requestId,
  };
  let evidence: EvidenceSet | null = null;
  try {
    if (plan.questionType === "edition" && plan.editionDate) {
      yield { type: "stage", name: "retrieve", detail: plan.editionDate };
      evidence = await gatherEditionEvidence({ editionDate: plan.editionDate, signal });
    } else if (plan.questionType === "overview" && (!visual || plan.classYear)) {
      // A class's photographs are its years' photographs, so those read the issues too.
      yield { type: "stage", name: "retrieve" };
      evidence = await gatherFrontPageEvidence({
        filters,
        classYear: plan.classYear,
        visual,
        signal,
        requestId,
      });
    }
  } catch (err) {
    // The direct read failed; the ranked search below still answers.
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId,
        stage: "retrieve",
        msg: "edition-table lookup failed; falling back to search",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    evidence = null;
  }
  if (!evidence) {
    if (plan.questionType !== "edition" && plan.questionType !== "overview") {
      yield { type: "stage", name: "retrieve" };
    }
    let collected;
    try {
      collected = await collectCandidates(searchParams);
    } catch (err) {
      throw new AskPipelineError("retrieve", err);
    }
    yield {
      type: "stage",
      name: "rerank",
      detail: `${collected.candidates.length} articles${
        stageDetailFor(collected) ? `, ${stageDetailFor(collected)}` : ""
      }`,
    };
    try {
      evidence = await rankEvidence(collected, searchParams);
    } catch (err) {
      throw new AskPipelineError("rerank", err);
    }
  }
  // What kind of piece each article is, its dates and its quotations: read
  // beside the coverage counts, so it adds no wait of its own.
  const [coverage, facts] = await Promise.all([
    coveragePromise,
    fetchArticleFacts(
      evidence.articles.map((a) => a.id),
      { signal, requestId }
    ),
  ]);
  const articles = evidence.articles.map((a) => {
    const known = facts.get(a.id);
    return known ? { ...a, facts: known } : a;
  });
  return { plan, filters, coverage, evidence: { ...evidence, articles } };
}

export async function* runAskPipeline(
  params: AskPipelineParams
): AsyncGenerator<AskPipelineEvent, void, void> {
  const { question, conversationHistory: history, signal, requestId } = params;
  const hasExplicitFilters = Boolean(
    params.explicitFilters.category ||
    params.explicitFilters.startDate ||
    params.explicitFilters.endDate
  );

  // ── Prepared answer ──
  if (params.allowPrepared && history.length === 0 && !hasExplicitFilters) {
    const prepared = await findPreparedAnswer(question, { signal, requestId });
    if (prepared) {
      yield { type: "stage", name: "generate" };
      yield {
        type: "sources",
        mode: prepared.mode,
        sourceArticles: prepared.sourceArticles,
        meta: {},
      };
      for (const chunk of preparedAnswerChunks(prepared.answer)) {
        yield { type: "delta", text: chunk };
      }
      yield {
        type: "result",
        result: {
          answer: prepared.answer,
          citations: prepared.citations,
          confidence: prepared.confidence,
          outcome: prepared.citations.length > 0 ? "answered" : "no_evidence",
          mode: prepared.mode,
          sourceArticles: prepared.sourceArticles,
          followUps: prepared.followUps,
          prepared: true,
          meta: {
            retrievalTimeMs: 0,
            generationTimeMs: 0,
            articlesSearched: prepared.sourceArticles.length,
            method: "none",
            preparedAnswer: true,
            ...retrievalIdentityMetadata(),
          },
        },
      };
      return;
    }
  }

  const { plan, coverage, evidence } = yield* gatherEvidenceForQuestion(params);
  const visual = plan.mode === "visual";
  const mode = plan.mode;
  const method: RetrievalMethod = evidence.method;
  const baseMeta: Partial<PipelineMeta> = {
    retrievalTimeMs: evidence.retrievalTimeMs + evidence.rerankTimeMs,
    articlesSearched: evidence.candidatesSearched,
    method,
    reformulatedQuery: plan.embeddingQuery !== question ? plan.embeddingQuery : undefined,
    complexity: plan.complexity,
    questionType: plan.questionType,
    ...(plan.reformulationDegraded ? { reformulationDegraded: true } : {}),
    ...(evidence.rankingDegraded ? { rerankDegraded: true } : {}),
    ...retrievalIdentityMetadata(),
    ...coverageMetadata(coverage),
  };
  yield {
    type: "sources",
    mode,
    sourceArticles: evidence.articles.map(toSourceArticle),
    meta: baseMeta,
  };

  const finish = (
    result: Omit<AskPipelineResult, "meta" | "mode" | "plan" | "evidence">,
    generationTimeMs: number,
    extra: Partial<PipelineMeta> = {}
  ): AskPipelineEvent => ({
    type: "result",
    result: {
      ...result,
      mode,
      plan,
      evidence: evidence ?? undefined,
      meta: {
        retrievalTimeMs: 0,
        articlesSearched: 0,
        method,
        ...baseMeta,
        generationTimeMs,
        ...extra,
      },
    },
  });

  // ── Nothing cleared the bar: say what the archive holds instead of guessing ──
  if (evidence.articles.length === 0) {
    yield finish(
      {
        answer: noEvidenceAnswer(evidence),
        citations: [],
        confidence: "low",
        outcome: "no_evidence",
        sourceArticles: evidence.nearest.map(toSourceArticle),
        followUps: [],
      },
      0
    );
    return;
  }

  // ── Write ──
  yield { type: "stage", name: "generate" };
  const followUpsPromise = generateFollowUps({
    question,
    articles: evidence.articles,
    signal,
    requestId,
  });
  let done:
    | {
        answer: string;
        citations: Citation[];
        outcome: AnswerOutcome;
        truncated: boolean;
        errorKind?: AskErrorKind;
        firstTokenMs?: number;
        generationTimeMs: number;
        model: string;
        review?: ReviewSummary;
        archiveCited?: boolean;
      }
    | undefined;
  for await (const event of writeAnswerStream({
    question,
    questionType: plan.questionType,
    visual,
    evidence,
    coverage,
    conversationContext: history.length > 0 ? formatHistoryForPrompt(history) : undefined,
    requestedEditionDate: plan.editionDate,
    classYear: plan.classYear,
    profile: params.writerProfile,
    signal,
    requestId,
  })) {
    if (event.type === "delta") yield event;
    else done = event;
  }
  if (!done) throw new AskPipelineError("generate", new Error("writer ended without a result"));

  if (done.outcome === "error") {
    yield finish(
      {
        answer: done.answer,
        citations: [],
        confidence: "low",
        outcome: "error",
        errorKind: done.errorKind,
        sourceArticles: [],
        followUps: [],
      },
      done.generationTimeMs
    );
    return;
  }

  // An answer with no citation rests on nothing the reader can check; one that
  // cites only the Archive records rests on exact counts the reader is shown.
  if (done.citations.length === 0 && !done.archiveCited) {
    yield finish(
      {
        answer: noEvidenceAnswer({ ...evidence, nearest: evidence.articles.slice(0, 3) }),
        citations: [],
        confidence: "low",
        outcome: "no_evidence",
        sourceArticles: evidence.articles.slice(0, 3).map(toSourceArticle),
        followUps: [],
      },
      done.generationTimeMs
    );
    return;
  }

  const followUps = await followUpsPromise;
  yield finish(
    {
      answer: done.answer,
      citations: done.citations,
      confidence: answerConfidence({
        citations: done.citations,
        evidence,
        truncated: done.truncated,
        archiveCited: done.archiveCited,
      }),
      outcome: "answered",
      sourceArticles: answerSources(done.answer, done.citations, evidence.articles).map(
        toSourceArticle
      ),
      followUps,
    },
    done.generationTimeMs,
    {
      firstTokenMs: done.firstTokenMs,
      writerModel: done.model,
      ...(done.truncated ? { truncated: true } : {}),
      ...(done.review ? { answerReview: done.review } : {}),
    }
  );
}
