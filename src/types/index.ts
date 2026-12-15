/**
 * Shared Type Definitions
 * Single source of truth for all types used across frontend and API layers.
 */

// ─── Frontend Types ─────────────────────────────────────────────

export interface Article {
  id: string;
  date: string;
  category: "Campus News" | "News" | "Sports" | "Arts & Entertainment" | "Opinion";
  headline: string;
  summary: string;
  fullText: string;
  imageUrls: string[];
  byline?: string | null;
  writerPosition?: string | null;
  page: number;
  isHero: boolean;
  isFeatured: boolean;
  imageCaption?: string | null;
  imageCaptions: (string | null)[];
  /** ids of duplicate copies the reader hides behind this one */
  aliasIds?: string[];
}

export interface EditionInfo {
  id: string;
  date: string;
  pageCount: number;
  articleCount: number;
}

export type AdCategory =
  | "Food & Drink"
  | "Entertainment"
  | "Services"
  | "Retail"
  | "Greek Life"
  | "Jobs"
  | "Housing"
  | "Education"
  | "Events"
  | "Other";

export type AdType = "display" | "classified";

export interface VintageAd {
  title: string;
  body: string;
  category?: AdCategory;
  adType?: AdType;
  displayText?: string;
  phone?: string;
  address?: string;
  price?: string;
  imageUrls?: string[];
}

export type WeatherSource =
  "NOAA_GHCN_DAILY_ARCHIVE" | "NOAA_DAILY_SUMMARIES" | "ACIS_STNDATA" | "OPEN_METEO_ARCHIVE";

export interface WeatherQuery {
  date: string;
  location_name?: string;
  lat?: number;
  lon?: number;
  state?: string;
  country?: string;
  station_id?: string;
  /**
   * Test and diagnostics switch. When true, skip station observations and use
   * reanalysis fallback directly.
   */
  force_fallback?: boolean;
}

export interface DailyWeatherRecord {
  date: string;
  tmax_c: number | null;
  tmin_c: number | null;
  precip_mm: number | null;
  source: WeatherSource;
  source_station_id: string | null;
  quality_flag: string | null;
  is_estimated: boolean;
  raw: Record<string, unknown>;
}

export interface MonthlyTrendingTrack {
  rank: number;
  title: string;
  artist: string;
  youtubeId: string;
}

export type MonthlyTrendingReason = "INVALID_DATE" | "NO_DATA" | null;

export type SectionId = "Top" | Article["category"] | "Ads" | "Classifieds" | "All";

export interface SearchResult {
  id: string;
  editionDate: string;
  category: Article["category"];
  headline: string;
  summary: string;
  byline: string | null;
  snippet: string;
  rank: number;
}

export interface PaginationInfo {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

// ─── OCR / Server-Side Types ────────────────────────────────────

export interface OcrImage {
  caption: string;
  position: string;
}

export interface OcrArticle {
  headline?: string;
  author?: string;
  writer_position?: string;
  category?: string;
  continues_on?: string;
  continued_from?: string;
  body?: string;
  images: OcrImage[];
  image_files: string[];
  source_pages: string[];
}

export interface OcrAd {
  business_name: string;
  body: string;
  image_files: string[];
}

export interface OcrEnrichedAd extends OcrAd {
  category: string;
  ad_type: string;
  display_text?: string;
  phone?: string;
  address?: string;
  price?: string;
}

export interface OcrEdition {
  edition_date: string;
  publication_info: string;
  articles: OcrArticle[];
  ads: OcrAd[];
  enriched_ads?: OcrEnrichedAd[];
  categories?: string[]; // parallel to articles[]; optional classification override
  other_content: { title: string; body: string }[];
}

// ─── RAG / "Ask the Archive" Types ──────────────────────────────

export interface Citation {
  articleId: string;
  contentRevisionId?: string;
  headline: string;
  editionDate: string;
}

export interface CitationSnapshot {
  articleId: string;
  contentRevisionId: string;
  headline: string;
  editionDate: string;
  category: string;
  summary: string;
  byline: string | null;
  bodySnippet: string;
  evidenceSnippet: string;
  imageUrls: string[];
  imageCaptions: (string | null)[];
}

export interface AskResponse {
  question: string;
  answer: string;
  citations: Citation[];
  confidence: "low" | "medium" | "high";
  mode: "text" | "visual";
  /**
   * Opaque correlation id for this request. Surfaced to the client so
   * feedback (thumbs up/down) can be attributed back to a specific
   * answer via POST /api/ask/feedback.
   */
  requestId: string;
  sessionId?: string;
  sourceArticles: {
    id: string;
    contentRevisionId?: string;
    headline: string;
    editionDate: string;
    category: string;
    summary: string;
    byline: string | null;
    bodySnippet: string;
    distance: number | null;
    imageUrls: string[];
    imageCaptions: (string | null)[];
  }[];
  followUpQuestions?: string[];
  meta: {
    retrievalTimeMs: number;
    generationTimeMs: number;
    totalTimeMs: number;
    articlesSearched: number;
    method: "hybrid" | "fts" | "vector" | "none";
    reformulatedQuery?: string;
    complexity?: "simple" | "complex";
    /** How the question was searched: lookup, broad, count, edition, or overview. */
    questionType?: "lookup" | "broad" | "count" | "edition" | "overview";
    /** Served from the offline-written answers to the suggested questions. */
    preparedAnswer?: boolean;
    /** From the writer's start to its first word. */
    firstTokenMs?: number;
    writerModel?: string;
    /** The writer hit its output limit; the answer may stop short. */
    truncated?: boolean;
    /** What the checks run after the answer streamed found, and the citations they added. */
    answerReview?: {
      flags: Array<{ kind: string; sentence: string; detail?: string }>;
      /** Uncited lines given a citation the check confirmed. */
      cited: number;
      /** Uncited lines no article stated (flagged, left as written). */
      unsupported: number;
      /** Cited lines their article contradicted (flagged, left as written). */
      contradicted: number;
      checkMs: number;
      /** The Archive records the writer could cite. */
      archiveRecords?: string[];
    };
    /**
     * Set when the reranker failed open: no judge scored these articles,
     * so their relevance was never vetted and confidence is capped.
     */
    rerankDegraded?: boolean;
    /**
     * Set when the reformulator never answered, so retrieval ran on a
     * locally derived keyword set instead of a rewritten query. Tells a
     * thin answer apart from a question the reformulator had nothing to
     * add to — both of which leave `reformulatedQuery` undefined.
     */
    reformulationDegraded?: boolean;
    corpusVersion?: string;
    indexBuildId?: string | null;
    pipelineVersion?: string;
    embeddingModel?: string;
    textEmbeddingInputVersion?: string;
    imageEmbeddingInputVersion?: string;
    retrievalTarget?: "versioned";
    coverage?: {
      intent: "absence" | "count" | "exhaustive" | "comparison";
      editionCount: number;
      articleCount: number;
      earliestEditionDate: string | null;
      latestEditionDate: string | null;
      requestedStartDate?: string;
      requestedEndDate?: string;
      category?: string;
      /** One entry per period when the question compares separate periods. */
      periods?: Array<{
        startDate: string;
        endDate: string;
        editionCount: number;
        articleCount: number;
      }>;
    };
  };
}

/**
 * Typed error envelope returned by the /api/ask* endpoints and by the
 * rate-limit middleware. The `kind` discriminant lets the client pick a
 * friendly UI message (countdown for rate_limit/budget, retry CTA for
 * timeout/network, requestId for server) without sniffing status codes.
 *
 * `error` is kept alongside `message` for compatibility with pre-redesign
 * consumers; prefer `message` going forward.
 */
/**
 * Why a request failed, in terms the transcript can act on. `network` is
 * client-only — the server cannot report that its own reply never
 * arrived — and `duplicate` means the same question is already being
 * answered in this conversation.
 */
export type AskErrorKind =
  "rate_limit" | "budget" | "timeout" | "network" | "server" | "bad_request" | "duplicate";

export interface AskError {
  kind: AskErrorKind;
  message: string;
  error: string; // legacy alias for `message`
  retryAfterSec?: number;
  requestId?: string;
  stage?: string;
  cause?: string;
}

/**
 * What an answer producer (the generation pipeline or the agent loop) is
 * telling the route it actually produced.
 *
 * `answered` and `no_evidence` are both real replies and both belong in
 * conversation history — "the archive does not cover this" is genuine
 * follow-up context. `error` is not a reply at all: the canned apologies
 * ("I encountered an error while generating an answer") used to be
 * persisted as history and replayed into the next prompt, so the model
 * would answer a follow-up having apparently said them. An `error`
 * outcome becomes an SSE `error` event or a typed 429/504/500 instead,
 * and is never stored.
 *
 * Wider than the wire-level `AskAnswerOutcome`, which only ever sees the
 * two outcomes that reach a `done` event.
 */
export type AnswerOutcome = "answered" | "no_evidence" | "error";
