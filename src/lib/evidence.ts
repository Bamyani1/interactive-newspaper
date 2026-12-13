/**
 * Evidence for Ask: turns a question plan into the articles the writer reads.
 *
 * A broad question is searched once per period, so every decade it spans
 * gets candidates of its own instead of whichever fortnight sits nearest the
 * query. One cross-encoder call then scores the whole pool, each period keeps
 * its best few, and unused places go to the best of the rest. Questions about
 * one issue or one stretch of years read the edition table directly.
 */

import type { ArticleFacts } from "@/src/lib/article-facts";
import {
  countMentionsByYear,
  fetchClassStories,
  fetchEditionArticles,
  fetchFrontPageArticles,
  queryPeriodHoldings,
  searchArticlesFuzzy,
  topicTimeline,
  type DecadeTimeline,
  type PeriodHoldings,
  type PlacedArticle,
  type RetrievalMethod,
  type RetrievedArticle,
  type YearMentionCount,
} from "@/src/lib/db";
import { embedQuery } from "@/src/lib/embeddings";
import {
  fallbackFtsQuery,
  normalizeFtsQuery,
  type ReformulatedQuery,
} from "@/src/lib/query-reformulator";
import { rerankArticles, voyageRelevanceScores, type RankedArticle } from "@/src/lib/reranker";
import {
  retrieveCandidates,
  type CandidateRetrievalResult,
  type RetrievalFilters,
} from "@/src/lib/retrieval";

export const ARCHIVE_START_YEAR = 1950;
export const ARCHIVE_END_YEAR = 2006;

export interface SearchPeriod {
  startDate: string;
  endDate: string;
  label: string;
}

export interface EvidenceArticle extends RankedArticle {
  /** Index into the evidence set's periods. */
  period: number;
  page?: number;
  /** Kind of piece, dates, quotations and figures, when article_facts has them. */
  facts?: ArticleFacts;
}

/** When the archive's articles on the question's topic ran, from every article. */
export interface TopicTimeline {
  query: string;
  decades: DecadeTimeline[];
}

export interface EvidenceSet {
  kind: "search" | "edition" | "front-pages";
  periods: SearchPeriod[];
  /** One entry per period; empty when the holdings query failed. */
  holdings: PeriodHoldings[];
  /** What the writer reads, in the order it should read them. */
  articles: EvidenceArticle[];
  /** The closest candidates that missed the bar, for an honest no-evidence reply. */
  nearest: EvidenceArticle[];
  mentionsByYear?: { query: string; counts: YearMentionCount[] };
  topicTimeline?: TopicTimeline;
  method: RetrievalMethod;
  candidatesSearched: number;
  /** Nothing scored the candidates: the order is the search's own. */
  rankingDegraded: boolean;
  retrievalTimeMs: number;
  rerankTimeMs: number;
}

/** How many articles the writer gets, by kind of question. */
const EVIDENCE_TARGET = { lookup: 12, broad: 24, visual: 15 } as const;
/** Candidates fetched across all searches before ranking. */
const CANDIDATE_POOL = { lookup: 40, broad: 120, visual: 60 } as const;
const MAX_SEARCHES = 12;
const MIN_PER_SEARCH = 8;
const MAX_PER_SEARCH = 40;
/** Article text the cross-encoder reads per candidate: the whole of almost every article. */
const RERANK_BODY_CHARS = 6_000;
const RERANK_TIMEOUT_MS = 8_000;
/**
 * rerank-3 relevance (0..1) a candidate needs to reach the writer. Provisional:
 * set from the score spread in the logged candidate lists, then tuned on the
 * broad-question eval. The fallback judge scores 0-10 on its own rubric.
 */
const VOYAGE_THRESHOLD = { text: 0.3, visual: 0.25 } as const;
const JUDGE_THRESHOLD = { text: 4, visual: 3 } as const;
const JUDGE_FALLBACK_CANDIDATES = 40;
/** A period this well stocked with no passing article gets one wider search. */
const THIN_PERIOD_MIN_EDITIONS = 10;
const THIN_PERIOD_RETRIES = 2;
const THIN_PERIOD_LIMIT = 30;
/** Front pages: at most this many lead stories from each issue, this many in all. */
const FRONT_PAGE_PER_EDITION = 3;
const FRONT_PAGE_TARGET = 30;
/** A stretch of years short enough to read issue by issue. */
const FRONT_PAGE_MAX_YEARS = 5;
/** A class's own stories, at most. */
const CLASS_STORY_LIMIT = 8;
const EDITION_ARTICLE_LIMIT = 40;
/** Below this many keyword hits a lookup also tries typo-tolerant matching. */
const FUZZY_FALLBACK_BELOW = 5;

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function yearSpan(range: { startDate: string; endDate: string }): number {
  return yearOf(range.endDate) - yearOf(range.startDate) + 1;
}

function periodLabel(startYear: number, endYear: number): string {
  if (startYear === endYear) return String(startYear);
  if (startYear % 10 === 0 && endYear === startYear + 9) return `${startYear}s`;
  if (startYear % 10 === 0 && endYear === ARCHIVE_END_YEAR && startYear === 2000) return "2000s";
  return `${startYear}–${endYear}`;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * A label true to a period's dates: whole years by year, whole months by
 * month, anything else by day, so "8 issues for 1970–1971" never stands for
 * a span that stops in March 1971.
 */
function rangeLabel(startDate: string, endDate: string): string {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  if (sm === 1 && sd === 1 && em === 12 && ed === 31) return periodLabel(sy, ey);
  const monthEnd = new Date(Date.UTC(ey, em, 0)).getUTCDate();
  if (sd === 1 && ed === monthEnd) {
    const from = MONTH_NAMES[sm - 1];
    const to = MONTH_NAMES[em - 1];
    if (sy !== ey) return `${from} ${sy}–${to} ${ey}`;
    return sm === em ? `${from} ${sy}` : `${from}–${to} ${sy}`;
  }
  const day = (y: number, m: number, d: number) => `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
  if (startDate === endDate) return day(sy, sm, sd);
  return `${day(sy, sm, sd)} to ${day(ey, em, ed)}`;
}

function period(startYear: number, endYear: number): SearchPeriod {
  return {
    startDate: `${startYear}-01-01`,
    endDate: `${endYear}-12-31`,
    label: periodLabel(startYear, endYear),
  };
}

/** Decade-aligned periods covering [startYear, endYear], clipped to the archive. */
function decades(startYear: number, endYear: number): SearchPeriod[] {
  const first = Math.max(startYear, ARCHIVE_START_YEAR);
  const last = Math.min(endYear, ARCHIVE_END_YEAR);
  const periods: SearchPeriod[] = [];
  for (let decade = Math.floor(first / 10) * 10; decade <= last; decade += 10) {
    periods.push(period(Math.max(decade, first), Math.min(decade + 9, last)));
  }
  return periods;
}

/** The whole searchable range, or the explicit filter's part of it. */
function wholeRange(filters: RetrievalFilters): SearchPeriod {
  const startDate = filters.startDate ?? `${ARCHIVE_START_YEAR}-01-01`;
  const endDate = filters.endDate ?? `${ARCHIVE_END_YEAR}-12-31`;
  const label = filters.startDate || filters.endDate ? rangeLabel(startDate, endDate) : "all";
  return { startDate, endDate, label };
}

/**
 * The periods a question is searched in. A comparison keeps the periods it
 * names. A survey or count spanning more than three years is searched decade
 * by decade; with no stated years, every decade the archive holds, or for an
 * event-implied span ("after Title IX") that span plus the decade before it,
 * so the answer can say what changed. Everything else is one search.
 */
export function planPeriods(plan: ReformulatedQuery, filters: RetrievalFilters): SearchPeriod[] {
  const surveys =
    plan.questionType === "broad" ||
    plan.questionType === "count" ||
    plan.questionType === "overview";
  if (plan.periods && plan.periods.length >= 2) {
    return plan.periods.map((p) => ({ ...p, label: rangeLabel(p.startDate, p.endDate) }));
  }
  if (!surveys) return [wholeRange(filters)];
  if (filters.startDate || filters.endDate) {
    const range = wholeRange(filters);
    return yearSpan(range) > 3 ? decades(yearOf(range.startDate), yearOf(range.endDate)) : [range];
  }
  if (plan.impliedStartDate && plan.impliedEndDate) {
    return decades(yearOf(plan.impliedStartDate) - 10, yearOf(plan.impliedEndDate));
  }
  return decades(ARCHIVE_START_YEAR, ARCHIVE_END_YEAR);
}

function periodIndexFor(date: string, periods: SearchPeriod[]): number {
  return periods.findIndex((p) => date >= p.startDate && date <= p.endDate);
}

/** `count` items spread evenly across `items`, keeping their order. */
function spread<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  const step = items.length / count;
  return Array.from({ length: count }, (_, i) => items[Math.floor(i * step)]);
}

function byDate(a: { editionDate: string; id: string }, b: { editionDate: string; id: string }) {
  return a.editionDate < b.editionDate
    ? -1
    : a.editionDate > b.editionDate
      ? 1
      : a.id.localeCompare(b.id);
}

function placed(article: PlacedArticle, periodIndex: number): EvidenceArticle {
  return { ...article, relevanceScore: 1, period: periodIndex, page: article.page };
}

async function holdingsFor(
  periods: SearchPeriod[],
  filters: RetrievalFilters,
  signal: AbortSignal,
  requestId: string
): Promise<PeriodHoldings[]> {
  return queryPeriodHoldings(periods, { category: filters.category, signal }).catch((err) => {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId,
        stage: "retrieve",
        msg: "period holdings unavailable; continuing without them",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    return [];
  });
}

/** One issue's articles, front page first. Null when no issue is near that date. */
export async function gatherEditionEvidence(params: {
  editionDate: string;
  signal: AbortSignal;
}): Promise<EvidenceSet | null> {
  const started = Date.now();
  const edition = await fetchEditionArticles(params.editionDate, { signal: params.signal });
  if (!edition) return null;
  const periods = [
    { startDate: edition.editionDate, endDate: edition.editionDate, label: edition.editionDate },
  ];
  const articles = edition.articles.slice(0, EDITION_ARTICLE_LIMIT).map((a) => placed(a, 0));
  return {
    kind: "edition",
    periods,
    holdings: [
      {
        startDate: edition.editionDate,
        endDate: edition.editionDate,
        editionCount: 1,
        articleCount: edition.articles.length,
        editionDates: [edition.editionDate],
      },
    ],
    articles,
    nearest: [],
    method: "none",
    candidatesSearched: edition.articles.length,
    rankingDegraded: false,
    retrievalTimeMs: Date.now() - started,
    rerankTimeMs: 0,
  };
}

/**
 * What a short stretch of years led with: lead stories from every issue,
 * spread evenly across the span, in date order. Null when the span is too
 * long to read this way.
 */
export async function gatherFrontPageEvidence(params: {
  filters: RetrievalFilters;
  /** A class's years: its own stories join the lead stories. */
  classYear?: number;
  /** Photographs asked for: only articles that have them. */
  visual?: boolean;
  signal: AbortSignal;
  requestId: string;
}): Promise<EvidenceSet | null> {
  const range = wholeRange(params.filters);
  if (!params.filters.startDate || yearSpan(range) > FRONT_PAGE_MAX_YEARS) return null;
  const started = Date.now();
  const [front, holdings, classOwn] = await Promise.all([
    fetchFrontPageArticles({
      startDate: range.startDate,
      endDate: range.endDate,
      perEdition: FRONT_PAGE_PER_EDITION,
      category: params.filters.category,
      withImages: params.visual,
      signal: params.signal,
    }),
    holdingsFor([range], params.filters, params.signal, params.requestId),
    params.classYear ? classStories(params.classYear, params) : Promise.resolve([]),
  ]);
  const target = params.visual ? EVIDENCE_TARGET.visual : FRONT_PAGE_TARGET;
  // Every issue's lead story before any issue's second story.
  const byRank = new Map<number, PlacedArticle[]>();
  const rankInEdition = new Map<string, number>();
  for (const article of front) {
    const rank = (rankInEdition.get(article.editionDate) ?? 0) + 1;
    rankInEdition.set(article.editionDate, rank);
    byRank.set(rank, [...(byRank.get(rank) ?? []), article]);
  }
  const taken = new Set(classOwn.map((a) => a.id));
  const chosen: PlacedArticle[] = [];
  for (const rank of [...byRank.keys()].sort((a, b) => a - b)) {
    const room = target - classOwn.length - chosen.length;
    if (room <= 0) break;
    chosen.push(...spread((byRank.get(rank) ?? []).filter((a) => !taken.has(a.id)), room));
  }
  const articles = [
    ...classOwn.map((a) => placed(a, 0)),
    ...chosen.map((a) => placed(a, 0)),
  ];
  // No photograph in the span: the ranked search looks wider.
  if (params.visual && articles.length === 0) return null;
  return {
    kind: "front-pages",
    periods: [range],
    holdings,
    articles: articles.sort(byDate),
    nearest: [],
    method: "none",
    candidatesSearched: front.length,
    rankingDegraded: false,
    retrievalTimeMs: Date.now() - started,
    rerankTimeMs: 0,
  };
}

/** A class's own stories, from fetchClassStories; when that fails, none. */
async function classStories(
  year: number,
  params: { filters: RetrievalFilters; visual?: boolean; signal: AbortSignal; requestId: string }
): Promise<PlacedArticle[]> {
  return fetchClassStories({
    classYear: year,
    limit: CLASS_STORY_LIMIT,
    category: params.filters.category,
    withImages: params.visual,
    signal: params.signal,
  }).catch((err) => {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId: params.requestId,
        stage: "retrieve",
        msg: "class stories unavailable; continuing without them",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    return [];
  });
}

interface ScoredPool {
  scores: Map<string, number>;
  threshold: number;
  degraded: boolean;
}

/**
 * Scores every candidate against the question with rerank-3 in one call. When
 * that fails, the Claude judge scores the strongest few from each period
 * instead, on its own 0-10 scale and threshold.
 */
async function scorePool(params: {
  query: string;
  pool: RetrievedArticle[];
  periods: SearchPeriod[];
  visual: boolean;
  signal: AbortSignal;
  requestId: string;
}): Promise<ScoredPool> {
  const voyage = await voyageRelevanceScores(params.query, params.pool, {
    signal: params.signal,
    requestId: params.requestId,
    bodyChars: RERANK_BODY_CHARS,
    timeoutMs: RERANK_TIMEOUT_MS,
  });
  if (voyage) {
    return {
      scores: new Map(params.pool.map((a, i) => [a.id, voyage[i]])),
      threshold: params.visual ? VOYAGE_THRESHOLD.visual : VOYAGE_THRESHOLD.text,
      degraded: false,
    };
  }
  // The pool is in search order within each period; take turns across them.
  const queues = params.periods.map((p) =>
    params.pool.filter((a) => a.editionDate >= p.startDate && a.editionDate <= p.endDate)
  );
  const shortlist: RetrievedArticle[] = [];
  for (let i = 0; shortlist.length < JUDGE_FALLBACK_CANDIDATES; i++) {
    const round = queues.map((q) => q[i]).filter((a): a is RetrievedArticle => Boolean(a));
    if (round.length === 0) break;
    shortlist.push(...round.slice(0, JUDGE_FALLBACK_CANDIDATES - shortlist.length));
  }
  const judged = await rerankArticles(params.query, shortlist, {
    ranking: "claude",
    minScore: 0,
    maxArticles: shortlist.length,
    signal: params.signal,
    requestId: params.requestId,
  });
  return {
    scores: new Map(judged.map((a) => [a.id, a.relevanceScore])),
    threshold: params.visual ? JUDGE_THRESHOLD.visual : JUDGE_THRESHOLD.text,
    degraded: judged.some((a) => a.rerankDegraded === true),
  };
}

function mergeInto(pool: Map<string, RetrievedArticle>, articles: RetrievedArticle[]): void {
  for (const article of articles) {
    const existing = pool.get(article.id);
    if (!existing) {
      pool.set(article.id, article);
      continue;
    }
    // Same article from another search: keep every passage that matched.
    const passages = [...(existing.matchedPassages ?? []), ...(article.matchedPassages ?? [])];
    existing.matchedPassages = [...new Set(passages)].slice(0, 3);
  }
}

function methodOf(results: CandidateRetrievalResult[]): RetrievalMethod {
  const fts = results.some((r) => r.signals.fts.count > 0);
  const vector = results.some((r) => r.signals.vector.count > 0);
  return fts && vector ? "hybrid" : fts ? "fts" : vector ? "vector" : "none";
}

export interface SearchParams {
  question: string;
  /** The question the ranker scores against: the reader's words, with any follow-up context. */
  judgeQuery: string;
  plan: ReformulatedQuery;
  filters: RetrievalFilters;
  /** Started on the raw question while the plan was written; may be absent. */
  speculative?: Promise<CandidateRetrievalResult | null>;
  /** The raw question's embedding, reused for thin-period retries. */
  rawEmbedding?: Promise<number[]>;
  timeoutMs: number;
  signal: AbortSignal;
  requestId: string;
}

/** Every candidate the searches found, before ranking. */
export interface CandidatePool {
  periods: SearchPeriod[];
  holdings: PeriodHoldings[];
  candidates: RetrievedArticle[];
  /** Every id seen, including candidates outside the periods. */
  seen: Set<string>;
  mentionsByYear?: { query: string; counts: YearMentionCount[] };
  topicTimeline?: TopicTimeline;
  method: RetrievalMethod;
  visual: boolean;
  size: keyof typeof EVIDENCE_TARGET;
  retrievalTimeMs: number;
}

const PHOTO_WORDS_RE = /\b(?:photo(?:graph)?s?|photographed|photography|pictures?|images?|pics?)\b/gi;

/**
 * The words counted over the whole archive. Photographs are counted from the
 * articles' images, never from the word: an article must contain every word
 * counted, and few say "photograph".
 */
export function countedWords(ftsQuery: string): string {
  return normalizeFtsQuery(
    ftsQuery.replace(PHOTO_WORDS_RE, " ").replace(/"([^"]*)"/g, (_, inner: string) => {
      const words = inner.replace(/\s+/g, " ").trim();
      return words ? `"${words}"` : " ";
    })
  );
}

/**
 * Searches each period for the main query and its sub-topics and merges in
 * the speculative search on the raw question.
 */
export async function collectCandidates(params: SearchParams): Promise<CandidatePool> {
  const { plan, filters, signal, requestId } = params;
  const started = Date.now();
  const visual = plan.mode === "visual";
  const periods = planPeriods(plan, filters);
  const size = visual ? "visual" : periods.length > 1 ? "broad" : "lookup";

  const facetRoom = Math.max(0, Math.floor(MAX_SEARCHES / periods.length) - 1);
  const queries = [
    { embeddingQuery: plan.embeddingQuery, ftsQuery: plan.ftsQuery },
    ...(plan.facets ?? []).slice(0, facetRoom),
  ];
  const perSearch = Math.min(
    MAX_PER_SEARCH,
    Math.max(MIN_PER_SEARCH, Math.round(CANDIDATE_POOL[size] / (periods.length * queries.length)))
  );
  const embeddings = queries.map((q) =>
    embedQuery(q.embeddingQuery, { signal, requestId, kind: visual ? "image" : "text" })
  );
  // An unawaited rejection here would surface as unhandled; each search
  // reports its own failure through allSettled below.
  embeddings.forEach((e) => e.catch(() => {}));

  const searches = periods.flatMap((p) =>
    queries.map((q, qi) =>
      retrieveCandidates({
        embeddingQuery: q.embeddingQuery,
        ftsQuery: q.ftsQuery,
        filters: { category: filters.category, startDate: p.startDate, endDate: p.endDate },
        limit: perSearch,
        vectorWeight: visual ? 0.7 : 0.6,
        onlyWithImages: visual,
        timeoutMs: params.timeoutMs,
        signal,
        requestId,
        queryEmbedding: embeddings[qi],
      })
    )
  );
  const counted = countedWords(plan.ftsQuery);
  const countsPromise =
    plan.questionType === "count" && counted
      ? countMentionsByYear(counted, {
          startDate: filters.startDate,
          endDate: filters.endDate,
          category: filters.category,
          signal,
        }).catch(() => null)
      : Promise.resolve(null);
  // Broad, photo and count answers say when a topic ran (first, last, its
  // photographs); a sample can't tell them.
  const timelinePromise =
    (size !== "lookup" || plan.questionType === "count") && counted
      ? topicTimeline(counted, {
          startDate: filters.startDate,
          endDate: filters.endDate,
          category: filters.category,
          signal,
        }).catch(() => null)
      : Promise.resolve(null);
  const [settled, holdings, speculative, counts, timeline] = await Promise.all([
    Promise.allSettled(searches),
    holdingsFor(periods, filters, signal, requestId),
    params.speculative ?? Promise.resolve(null),
    countsPromise,
    timelinePromise,
  ]);

  const results = settled
    .filter((s): s is PromiseFulfilledResult<CandidateRetrievalResult> => s.status === "fulfilled")
    .map((s) => s.value);
  if (results.length === 0 && !speculative) {
    const failure = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
    throw failure?.reason ?? new Error("every archive search failed");
  }
  if (speculative) results.push(speculative);

  const pool = new Map<string, RetrievedArticle>();
  for (const result of results) {
    // The speculative search ran before the plan said this was a photo question.
    mergeInto(pool, visual ? result.articles.filter((a) => a.imageUrls.length > 0) : result.articles);
  }
  const keywordHits = results.reduce((sum, r) => sum + r.signals.fts.count, 0);
  if (keywordHits < FUZZY_FALLBACK_BELOW && size === "lookup") {
    const fuzzy = await searchArticlesFuzzy(plan.ftsQuery, {
      limit: 10,
      category: filters.category,
      startDate: periods[0].startDate,
      endDate: periods[0].endDate,
      onlyWithImages: visual,
      signal,
    }).catch(() => []);
    mergeInto(pool, fuzzy);
  }
  // Candidates outside every period (a speculative hit from a decade the
  // comparison leaves out) are not evidence for this question.
  const candidates = [...pool.values()].filter((a) => periodIndexFor(a.editionDate, periods) >= 0);
  return {
    periods,
    holdings,
    candidates,
    seen: new Set(pool.keys()),
    ...(counts ? { mentionsByYear: { query: counted, counts } } : {}),
    ...(timeline && timeline.length > 0
      ? { topicTimeline: { query: counted, decades: timeline } }
      : {}),
    method: methodOf(results),
    visual,
    size,
    retrievalTimeMs: Date.now() - started,
  };
}

/**
 * Scores the pool once, gives a well-stocked silent period one wider search,
 * and keeps each period's best few, then the best of the rest.
 */
export async function rankEvidence(
  collected: CandidatePool,
  params: SearchParams
): Promise<EvidenceSet> {
  const { plan, filters, signal, requestId } = params;
  const { periods, holdings, visual, size, retrievalTimeMs } = collected;
  const candidates = [...collected.candidates];
  const rerankStarted = Date.now();
  const empty = (): EvidenceSet => ({
    kind: "search",
    periods,
    holdings,
    articles: [],
    nearest: [],
    ...(collected.mentionsByYear ? { mentionsByYear: collected.mentionsByYear } : {}),
    ...(collected.topicTimeline ? { topicTimeline: collected.topicTimeline } : {}),
    method: collected.method,
    candidatesSearched: 0,
    rankingDegraded: false,
    retrievalTimeMs,
    rerankTimeMs: 0,
  });
  if (candidates.length === 0) return empty();
  const scored = await scorePool({
    query: params.judgeQuery,
    pool: candidates,
    periods,
    visual,
    signal,
    requestId,
  });

  // A well-stocked period with nothing over the bar gets one wider search on
  // the reader's own words before it is reported as silent.
  const passes = (a: RetrievedArticle) => (scored.scores.get(a.id) ?? -1) >= scored.threshold;
  const thin = periods
    .map((p, i) => ({ p, i }))
    .filter(
      ({ i }) =>
        periods.length > 1 &&
        (holdings[i]?.editionCount ?? 0) >= THIN_PERIOD_MIN_EDITIONS &&
        !candidates.some((a) => periodIndexFor(a.editionDate, periods) === i && passes(a))
    )
    .slice(0, THIN_PERIOD_RETRIES);
  if (thin.length > 0 && !scored.degraded) {
    const retried = await Promise.allSettled(
      thin.map(({ p }) =>
        retrieveCandidates({
          embeddingQuery: params.question,
          ftsQuery: fallbackFtsQuery(params.question),
          filters: { category: filters.category, startDate: p.startDate, endDate: p.endDate },
          limit: THIN_PERIOD_LIMIT,
          vectorWeight: 0.8,
          onlyWithImages: visual,
          timeoutMs: params.timeoutMs,
          signal,
          requestId,
          ...(params.rawEmbedding && !visual ? { queryEmbedding: params.rawEmbedding } : {}),
        })
      )
    );
    const fresh = retried
      .filter(
        (s): s is PromiseFulfilledResult<CandidateRetrievalResult> => s.status === "fulfilled"
      )
      .flatMap((s) => s.value.articles)
      .filter((a) => !collected.seen.has(a.id));
    const unique = [...new Map(fresh.map((a) => [a.id, a])).values()];
    if (unique.length > 0) {
      const extra = await voyageRelevanceScores(params.judgeQuery, unique, {
        signal,
        requestId,
        bodyChars: RERANK_BODY_CHARS,
        timeoutMs: RERANK_TIMEOUT_MS,
      });
      if (extra) {
        unique.forEach((a, i) => scored.scores.set(a.id, extra[i]));
        candidates.push(...unique);
      }
    }
  }

  const ranked: EvidenceArticle[] = candidates
    .filter((a) => scored.scores.has(a.id))
    .map((a) => ({
      ...a,
      relevanceScore: scored.scores.get(a.id) ?? 0,
      period: periodIndexFor(a.editionDate, periods),
      ...(scored.degraded ? { rerankDegraded: true as const } : {}),
    }))
    .sort((a, b) => b.relevanceScore - a.relevanceScore);
  const passing = ranked.filter((a) => a.relevanceScore >= scored.threshold);

  // Each period's best few, then the best of the rest.
  const target = EVIDENCE_TARGET[size];
  const quota = Math.ceil(target / periods.length);
  const chosen = new Set<EvidenceArticle>();
  periods.forEach((_, i) => {
    passing
      .filter((a) => a.period === i)
      .slice(0, quota)
      .forEach((a) => chosen.add(a));
  });
  for (const article of passing) {
    if (chosen.size >= target) break;
    chosen.add(article);
  }
  const selected = [...chosen].slice(0, target);
  const articles = size === "lookup" ? selected : selected.sort(byDate);

  // eslint-disable-next-line no-console -- structured retrieval telemetry
  console.info(
    JSON.stringify({
      level: "info",
      route: "/api/ask",
      requestId,
      stage: "rerank",
      msg: "evidence selected",
      questionType: plan.questionType,
      threshold: scored.threshold,
      rankingDegraded: scored.degraded,
      thinPeriodRetries: thin.map(({ p }) => p.label),
      periods: periods.map((p, i) => ({
        label: p.label,
        editions: holdings[i]?.editionCount,
        candidates: ranked
          .filter((a) => a.period === i)
          .map((a) => `${a.id}:${a.relevanceScore.toFixed(3)}`),
        selected: articles.filter((a) => a.period === i).map((a) => a.id),
      })),
    })
  );

  return {
    kind: "search",
    periods,
    holdings,
    articles,
    nearest: passing.length === 0 ? ranked.slice(0, 3) : [],
    ...(collected.mentionsByYear ? { mentionsByYear: collected.mentionsByYear } : {}),
    ...(collected.topicTimeline ? { topicTimeline: collected.topicTimeline } : {}),
    method: collected.method,
    candidatesSearched: candidates.length,
    rankingDegraded: scored.degraded,
    retrievalTimeMs,
    rerankTimeMs: Date.now() - rerankStarted,
  };
}
