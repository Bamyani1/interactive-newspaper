import { createSql } from "@/src/lib/sql";
import type { Article, EditionInfo, VintageAd } from "@/src/types";
import { createHash } from "crypto";
import {
  RAG_EMBEDDING_MODEL,
  RAG_IMAGE_EMBEDDING_MODEL,
  RAG_IMAGE_EMBEDDING_INPUT_VERSION,
  RAG_TEXT_EMBEDDING_INPUT_VERSION,
} from "@/src/lib/rag-model-config";
import { getRagRetrievalConfig } from "@/src/lib/rag-index-config";
import { DbTimeoutError, runWithDbTimeout } from "@/src/lib/db-timeout";
import { loadServingPointer } from "@/src/lib/rag-serving-pointer";
import { cleanByline, cleanWriterPosition } from "@/src/lib/byline";
import { rebuildQuery, suggestionWords, type WordMatch } from "@/src/lib/search-suggest";

// The timeout race lives in db-timeout.ts so callers that must not import
// this module (it builds a Neon client below, at module load) can still
// bound a query. Re-exported here so every existing `instanceof` check and
// test mock keeps resolving through `@/src/lib/db`.
export { DbTimeoutError, runWithDbTimeout };

// Neon's serverless driver uses HTTP — no persistent connection, no pool.
// Each query is a single HTTP request, ideal for Vercel serverless functions.
const sql = createSql(process.env.DATABASE_URL!);

const HYBRID_SEARCH_TIMEOUT_MS = 8_000;

const RAG_SCHEMA_PROBE_TTL_MS = 30_000;
let ragV2TablesAvailable: { value: boolean; checkedAt: number } | null = null;
let ragIndexBuildReadyOverride: boolean | null = null;
const ragIndexBuildReadiness = new Map<string, { checkedAt: number; indexBuildId: string }>();

async function hasRagV2Tables(signal: AbortSignal): Promise<boolean> {
  if (
    ragV2TablesAvailable !== null &&
    Date.now() - ragV2TablesAvailable.checkedAt < RAG_SCHEMA_PROBE_TTL_MS
  ) {
    return ragV2TablesAvailable.value;
  }
  const rows = await sql.query(
    "SELECT to_regclass('public.article_chunks') IS NOT NULL AS chunks, to_regclass('public.article_images') IS NOT NULL AS images",
    [],
    { fetchOptions: { signal } }
  );
  const value = Boolean(rows[0]?.chunks && rows[0]?.images);
  ragV2TablesAvailable = { value, checkedAt: Date.now() };
  return value;
}

export function _setRagV2TablesAvailableForTests(value: boolean | null): void {
  ragV2TablesAvailable = value === null ? null : { value, checkedAt: Date.now() };
}

export function _setRagIndexBuildReadyForTests(value: boolean | null): void {
  ragIndexBuildReadyOverride = value;
  ragIndexBuildReadiness.clear();
}

async function assertConfiguredIndexBuildReady(signal: AbortSignal): Promise<string> {
  await loadServingPointer();
  const config = getRagRetrievalConfig();
  const indexBuildId = config.activeIndexBuildId;
  if (ragIndexBuildReadyOverride !== null) {
    if (!ragIndexBuildReadyOverride) {
      throw new Error(`RAG index build ${indexBuildId} is not ready.`);
    }
    return indexBuildId;
  }

  const cached = ragIndexBuildReadiness.get(config.cacheIdentity);
  if (cached && Date.now() - cached.checkedAt < RAG_SCHEMA_PROBE_TTL_MS) {
    return cached.indexBuildId;
  }

  const rows = await sql.query(
    `SELECT id, corpus_version, status, pipeline_version, embedding_model,
            image_embedding_model, embedding_dims,
            text_embedding_input_version, image_embedding_input_version,
            (SELECT COUNT(*)::int FROM rag_index_builds active
             WHERE active.corpus_version = build.corpus_version
               AND active.status = 'active') AS active_count
       FROM rag_index_builds build
      WHERE id = $1`,
    [indexBuildId],
    { fetchOptions: { signal } }
  );
  const build = rows[0];
  if (!build) {
    throw new Error(`Configured RAG index build ${indexBuildId} does not exist.`);
  }
  const mismatches = [
    build.corpus_version !== config.corpusVersion && "corpus_version",
    build.pipeline_version !== config.pipelineVersion && "pipeline_version",
    build.embedding_model !== config.embeddingModel && "embedding_model",
    build.image_embedding_model !== config.imageEmbeddingModel && "image_embedding_model",
    Number(build.embedding_dims) !== config.embeddingDims && "embedding_dims",
    build.text_embedding_input_version !== config.textEmbeddingInputVersion &&
      "text_embedding_input_version",
    build.image_embedding_input_version !== config.imageEmbeddingInputVersion &&
      "image_embedding_input_version",
    build.status !== "active" && "status",
    Number(build.active_count) !== 1 && "active_count",
  ].filter(Boolean);
  if (mismatches.length > 0) {
    throw new Error(
      `Configured RAG index build ${indexBuildId} failed readiness validation: ${mismatches.join(", ")}.`
    );
  }

  ragIndexBuildReadiness.set(config.cacheIdentity, {
    checkedAt: Date.now(),
    indexBuildId,
  });
  return indexBuildId;
}

// ─── Edition Queries ─────────────────────────────────────────────

interface QueryEditionsOptions {
  limit?: number;
  offset?: number;
  startDate?: string;
  endDate?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function queryEditions(options: QueryEditionsOptions = {}): Promise<{
  editions: EditionInfo[];
  pagination: { total: number; limit: number; offset: number; hasMore: boolean };
}> {
  const limit = options.limit ?? 100;
  const offset = options.offset ?? 0;
  const startDate = options.startDate ?? null;
  const endDate = options.endDate ?? null;

  // The internal layout helper (src/lib/editions-server.ts) calls this with a
  // large limit and ignores `pagination` — so the COUNT query is only relevant
  // when /api/editions is hit by an external/paginating consumer. Keeping it
  // here gives those consumers a correct `total` and `hasMore`.
  const [countResult, rows] = await runWithDbTimeout(
    "queryEditions",
    (signal) =>
      sql.transaction(
        [
          sql`
        SELECT COUNT(*)::int as total FROM editions
        WHERE (${startDate}::text IS NULL OR date >= ${startDate})
          AND (${endDate}::text IS NULL OR date <= ${endDate})
      `,
          sql`
        SELECT date, publication_info, page_count, article_count
        FROM editions
        WHERE (${startDate}::text IS NULL OR date >= ${startDate})
          AND (${endDate}::text IS NULL OR date <= ${endDate})
        ORDER BY date DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
        ],
        { readOnly: true, fetchOptions: { signal } }
      ),
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
  const total = countResult[0].total;

  const editions: EditionInfo[] = rows.map((r) => ({
    id: r.date,
    date: r.date,
    pageCount: r.page_count,
    articleCount: r.article_count,
  }));

  return {
    editions,
    pagination: { total, limit, offset, hasMore: offset + limit < total },
  };
}

export interface ArchiveCoverageStats {
  editionCount: number;
  articleCount: number;
  earliestEditionDate: string | null;
  latestEditionDate: string | null;
  retrievalTarget: "versioned";
}

/**
 * Pre-computed chronological digest for a single archive year, or null when
 * absent (year not digested, or table not yet migrated — callers degrade).
 */
export async function fetchYearDigest(year: number, signal?: AbortSignal): Promise<string | null> {
  const rows = (await sql.query(`SELECT digest FROM year_digests WHERE year = $1`, [year], {
    fetchOptions: { signal },
  })) as Array<{ digest: string }>;
  return rows[0]?.digest ?? null;
}

export async function queryArchiveCoverage(
  options: {
    startDate?: string;
    endDate?: string;
    category?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<ArchiveCoverageStats> {
  const startDate = options.startDate ?? null;
  const endDate = options.endDate ?? null;
  const category = options.category ?? null;
  const timeoutMs = options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS;

  return runWithDbTimeout(
    "queryArchiveCoverage",
    async (signal) => {
      await loadServingPointer();
      if (!(await hasRagV2Tables(signal))) {
        throw new Error(
          "Versioned RAG coverage was selected, but its required tables are unavailable."
        );
      }
      const indexBuildId = await assertConfiguredIndexBuildReady(signal);
      const rows = (await sql.query(
        `WITH indexed_articles AS (
           SELECT DISTINCT a.id, a.edition_date
             FROM articles a
            WHERE ($1::text IS NULL OR a.edition_date >= $1)
              AND ($2::text IS NULL OR a.edition_date <= $2)
              AND ($3::text IS NULL OR a.category = $3)
              AND (
                EXISTS (
                  SELECT 1 FROM article_chunks c
                   WHERE c.article_id = a.id
                     AND c.index_build_id = $4
                )
                OR EXISTS (
                  SELECT 1 FROM article_images i
                   WHERE i.article_id = a.id
                     AND i.index_build_id = $4
                )
              )
         )
         SELECT COUNT(DISTINCT edition_date)::int AS edition_count,
                COUNT(*)::int AS article_count,
                MIN(edition_date)::text AS earliest_edition_date,
                MAX(edition_date)::text AS latest_edition_date
           FROM indexed_articles`,
        [startDate, endDate, category, indexBuildId],
        { fetchOptions: { signal } }
      )) as Record<string, unknown>[];

      const row = rows[0] ?? {};
      return {
        editionCount: Number(row.edition_count ?? 0),
        articleCount: Number(row.article_count ?? 0),
        earliestEditionDate:
          typeof row.earliest_edition_date === "string" ? row.earliest_edition_date : null,
        latestEditionDate:
          typeof row.latest_edition_date === "string" ? row.latest_edition_date : null,
        retrievalTarget: "versioned",
      };
    },
    timeoutMs,
    options.signal
  );
}

export async function queryEditionByDate(date: string): Promise<{
  edition: { id: string; date: string; pageCount: number; publicationInfo: string };
  articles: Article[];
  ads: VintageAd[];
} | null> {
  const editionRows = await sql`
    SELECT date, publication_info, page_count FROM editions WHERE date = ${date}
  `;

  if (editionRows.length === 0) return null;
  const ed = editionRows[0];

  const [articleRows, adRows] = await sql.transaction([
    sql`
      SELECT id, edition_date, position, category, headline, summary, full_text,
             byline, writer_position, page, is_hero, is_featured, image_urls, image_caption, image_captions
      FROM articles WHERE edition_date = ${date}
      ORDER BY position
    `,
    sql`
      SELECT position, title, body, category, ad_type, display_text, phone, address, price, image_urls
      FROM ads WHERE edition_date = ${date}
      ORDER BY position
    `,
  ]);

  const articles: Article[] = articleRows.map((r) => ({
    id: r.id,
    date: r.edition_date,
    category: r.category,
    headline: r.headline,
    summary: r.summary,
    fullText: r.full_text,
    imageUrls: r.image_urls ?? [],
    byline: cleanByline(r.byline),
    writerPosition: cleanWriterPosition(r.writer_position),
    page: r.page,
    isHero: r.is_hero,
    isFeatured: r.is_featured,
    imageCaption: r.image_caption ?? null,
    imageCaptions: r.image_captions ?? [],
  }));

  const ads: VintageAd[] = adRows.map((r) => ({
    title: r.title,
    body: r.body,
    category: r.category ?? undefined,
    adType: r.ad_type ?? undefined,
    displayText: r.display_text ?? undefined,
    phone: r.phone ?? undefined,
    address: r.address ?? undefined,
    price: r.price ?? undefined,
    imageUrls: r.image_urls?.length ? r.image_urls : undefined,
  }));

  return {
    edition: {
      id: date,
      date,
      pageCount: ed.page_count,
      publicationInfo: ed.publication_info ?? "",
    },
    articles,
    ads,
  };
}

// ─── Search Queries ──────────────────────────────────────────────

interface SearchOptions {
  query: string;
  category?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  limit?: number;
  offset?: number;
  /** second copies of a story, left out as the reader leaves them out */
  hiddenIds?: string[];
}

interface SearchResultRow {
  id: string;
  editionDate: string;
  category: string;
  headline: string;
  summary: string;
  byline: string | null;
  snippet: string;
  rank: number;
}

export async function searchArticles(
  options: SearchOptions
): Promise<{ results: SearchResultRow[]; total: number }> {
  const { query, limit = 20, offset = 0 } = options;
  const category = options.category ?? null;
  const startDate = options.startDate ?? null;
  const endDate = options.endDate ?? null;
  const hiddenIds = options.hiddenIds ?? [];

  const countResult = await sql`
    SELECT COUNT(*)::int as total
    FROM articles a, websearch_to_tsquery('english', ${query}) q
    WHERE a.search_vector @@ q
      AND (${category}::text IS NULL OR a.category = ${category})
      AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
      AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
      AND NOT (a.id = ANY(${hiddenIds}::text[]))
  `;

  const rows = await sql`
    SELECT a.id, a.edition_date, a.category, a.headline, a.summary, a.byline,
      ts_headline('english', a.body_plain, q,
        'StartSel=<mark>, StopSel=</mark>, MaxFragments=3, MaxWords=30'
      ) as snippet,
      ts_rank(a.search_vector, q) as rank
    FROM articles a, websearch_to_tsquery('english', ${query}) q
    WHERE a.search_vector @@ q
      AND (${category}::text IS NULL OR a.category = ${category})
      AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
      AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
      AND NOT (a.id = ANY(${hiddenIds}::text[]))
    ORDER BY rank DESC
    LIMIT ${limit} OFFSET ${offset}
  `;

  return {
    results: rows.map((r) => {
      // Guard against NaN from parseFloat(null) or malformed rank values.
      // FTS rank is a ts_rank float; if something weird comes back from the
      // DB we'd rather serve 0 than let NaN corrupt downstream sort/compare.
      // See docs/issues/0006.
      const rankValue = parseFloat(r.rank);
      return {
        id: r.id,
        editionDate: r.edition_date,
        category: r.category,
        headline: r.headline,
        summary: r.summary,
        byline: cleanByline(r.byline),
        snippet: r.snippet,
        rank: Number.isFinite(rankValue) ? rankValue : 0,
      };
    }),
    total: countResult[0].total,
  };
}

export interface DuplicateCandidate {
  id: string;
  editionDate: string;
  category: string;
  headline: string;
  fullText: string;
  isHero: boolean;
  isFeatured: boolean;
}

/**
 * Stories that may be printed twice in one edition: those sharing an edition
 * and the first 40 letters and digits of their text, in print order. A loose
 * match; the reader's own rule (src/lib/edition-rules.ts) decides.
 */
export async function queryDuplicateCandidates(): Promise<DuplicateCandidate[]> {
  return runWithDbTimeout(
    "queryDuplicateCandidates",
    async (signal) => {
      const rows = (await sql.query(
        `SELECT id, edition_date, category, headline, full_text, is_hero, is_featured
           FROM (SELECT a.*, count(*) OVER (PARTITION BY a.edition_date, left(k.key, 40)) AS copies
                   FROM articles a,
                        LATERAL (SELECT regexp_replace(lower(left(coalesce(a.body_plain, ''), 300)),
                                                       '[^a-z0-9]+', '', 'g') AS key) k
                  WHERE length(k.key) >= 40) candidates
          WHERE copies > 1
          ORDER BY edition_date, position`,
        [],
        { fetchOptions: { signal } }
      )) as Record<string, unknown>[];
      return rows.map((r) => ({
        id: String(r.id),
        editionDate: String(r.edition_date),
        category: String(r.category ?? ""),
        headline: typeof r.headline === "string" ? r.headline : "",
        fullText: typeof r.full_text === "string" ? r.full_text : "",
        isHero: r.is_hero === true,
        isFeatured: r.is_featured === true,
      }));
    },
    10_000
  );
}

const SUGGEST_TIMEOUT_MS = 3_000;

/**
 * "Did you mean …?" for a search that found nothing: each query word the
 * archive never uses (or uses far less than a close word) is swapped for the
 * closest word from search_words (migration 0019), favouring common words of a
 * similar length. Offered only if the new query finds something with the same
 * filters. Null when there is nothing better, or if search_words is missing.
 */
export async function suggestSearchQuery(options: SearchOptions): Promise<string | null> {
  const words = suggestionWords(options.query);
  if (words.length === 0) return null;
  const category = options.category ?? null;
  const startDate = options.startDate ?? null;
  const endDate = options.endDate ?? null;
  try {
    return await runWithDbTimeout(
      "suggestSearchQuery",
      async (signal) => {
        const rows = await sql.query(
          `SELECT q.word,
                  (SELECT s.articles FROM search_words s WHERE s.word = q.word) AS own,
                  c.word AS closest, c.articles AS closest_articles
             FROM unnest($1::text[]) AS q(word)
             LEFT JOIN LATERAL (
               SELECT s.word, s.articles FROM search_words s
                WHERE s.word % q.word AND s.word <> q.word
                ORDER BY similarity(s.word, q.word) + 0.04 * ln(s.articles)
                         - 0.05 * abs(length(s.word) - length(q.word)) DESC, s.word
                LIMIT 1
             ) c ON true`,
          [words],
          { fetchOptions: { signal } }
        );
        const matches: WordMatch[] = rows.map((r) => ({
          word: r.word,
          own: r.own == null ? null : Number(r.own),
          closest: r.closest ?? null,
          closestArticles: r.closest_articles == null ? null : Number(r.closest_articles),
        }));
        const suggestion = rebuildQuery(options.query, matches);
        if (!suggestion) return null;
        const found = await sql.query(
          `SELECT EXISTS (
             SELECT 1 FROM articles a, websearch_to_tsquery('english', $1) q
              WHERE a.search_vector @@ q
                AND ($2::text IS NULL OR a.category = $2)
                AND ($3::text IS NULL OR a.edition_date >= $3)
                AND ($4::text IS NULL OR a.edition_date <= $4)
           ) AS found`,
          [suggestion, category, startDate, endDate],
          { fetchOptions: { signal } }
        );
        return found[0]?.found ? suggestion : null;
      },
      SUGGEST_TIMEOUT_MS
    );
  } catch (error) {
    // a suggestion is a nicety: a missing table or slow query never fails the search
    console.warn("[search] no suggestion:", error instanceof Error ? error.message : error);
    return null;
  }
}

// ─── Vector / RAG Queries ────────────────────────────────────────

export interface RetrievedArticle {
  id: string;
  editionDate: string;
  category: string;
  headline: string;
  summary: string;
  byline: string | null;
  bodyPlain: string;
  distance: number | null;
  source: "vector" | "fts" | "both";
  imageUrls: string[];
  imageCaptions: (string | null)[];
  /** Immutable revision identity. Legacy rows use a deterministic content hash. */
  contentRevisionId?: string;
  /** Retrieval-local evidence, populated by chunk/image indexes when available. */
  matchedPassages?: string[];
}

/**
 * How a candidate set was actually produced. "none" is a first-class member,
 * not an absence: both signals can succeed and return zero rows, and calling
 * that "hybrid" hides the exact signature of a serving filter that matches no
 * rows. Callers must not widen this union locally.
 */
export type RetrievalMethod = "hybrid" | "fts" | "vector" | "none";

interface VectorSearchOptions {
  limit?: number;
  category?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  onlyWithImages?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  /**
   * Stratify candidate selection across the months of the requested date
   * range instead of pure similarity order. For broad survey questions
   * ("what happened in 1986?") top-k cosine clusters on two or three
   * months; month-stratified selection guarantees the best article of
   * every covered month is considered before any month's second-best.
   */
  temporalStratify?: boolean;
}

interface RagResultRow {
  id?: string;
  edition_date?: string;
  category?: string;
  headline?: string;
  summary?: string;
  byline?: string | null;
  body_plain?: string;
  image_urls?: string[] | null;
  image_captions?: (string | null)[] | null;
  distance?: string | number | null;
  chunk_text?: string | null;
  matched_caption?: string | null;
  matched_image_url?: string | null;
  content_revision_id?: string | null;
}

export function legacyContentRevisionId(
  article: Pick<
    RetrievedArticle,
    | "id"
    | "editionDate"
    | "category"
    | "headline"
    | "summary"
    | "byline"
    | "bodyPlain"
    | "imageUrls"
    | "imageCaptions"
  >
): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        id: article.id,
        editionDate: article.editionDate,
        category: article.category,
        headline: article.headline,
        summary: article.summary,
        byline: article.byline,
        bodyPlain: article.bodyPlain,
        imageUrls: article.imageUrls,
        imageCaptions: article.imageCaptions,
      })
    )
    .digest("hex");
  return `legacy-sha256:${digest}`;
}

function retrievedFromRow(row: RagResultRow, source: "vector" | "fts"): RetrievedArticle {
  const distanceValue = Number.parseFloat(String(row.distance ?? ""));
  let imageUrls: string[] = Array.isArray(row.image_urls) ? row.image_urls : [];
  let imageCaptions: (string | null)[] = Array.isArray(row.image_captions)
    ? row.image_captions
    : [];
  if (row.matched_image_url && imageUrls.includes(row.matched_image_url)) {
    const matchedIndex = imageUrls.indexOf(row.matched_image_url);
    imageUrls = [imageUrls[matchedIndex], ...imageUrls.filter((_, i) => i !== matchedIndex)];
    imageCaptions = [
      imageCaptions[matchedIndex] ?? row.matched_caption ?? null,
      ...imageCaptions.filter((_, i) => i !== matchedIndex),
    ];
  }
  const passage = cleanEvidencePassage(row.chunk_text ?? row.matched_caption);
  const article: RetrievedArticle = {
    id: row.id ?? "",
    editionDate: row.edition_date ?? "",
    category: row.category ?? "",
    headline: row.headline ?? "",
    summary: row.summary ?? "",
    byline: row.byline ?? null,
    bodyPlain: row.body_plain ?? "",
    distance: Number.isFinite(distanceValue) ? distanceValue : null,
    source,
    imageUrls,
    imageCaptions,
    matchedPassages: passage ? [passage] : [],
  };
  article.contentRevisionId = row.content_revision_id?.trim() || legacyContentRevisionId(article);
  return article;
}

function cleanEvidencePassage(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<\/?b>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function promoteMatchedImage(article: RetrievedArticle, row: RagResultRow): void {
  if (!row.matched_image_url) return;
  const matchedIndex = article.imageUrls.indexOf(row.matched_image_url);
  if (matchedIndex < 0) return;

  const matchedUrl = article.imageUrls[matchedIndex];
  const matchedCaption = article.imageCaptions[matchedIndex] ?? row.matched_caption ?? null;
  article.imageUrls = [
    matchedUrl,
    ...article.imageUrls.filter((_, index) => index !== matchedIndex),
  ];
  article.imageCaptions = [
    matchedCaption,
    ...article.imageCaptions.filter((_, index) => index !== matchedIndex),
  ];
}

function aggregateEvidenceRows(
  rows: RagResultRow[],
  source: "vector" | "fts",
  limit: number
): RetrievedArticle[] {
  const results = new Map<string, RetrievedArticle>();
  for (const row of rows) {
    if (!row.id) continue;
    const existing = results.get(row.id);
    const passage = cleanEvidencePassage(row.chunk_text ?? row.matched_caption);
    if (existing) {
      promoteMatchedImage(existing, row);
      if (passage && !existing.matchedPassages?.includes(passage)) {
        existing.matchedPassages = [...(existing.matchedPassages ?? []), passage];
      }
      continue;
    }
    if (results.size >= limit) continue;
    results.set(row.id, retrievedFromRow(row, source));
  }
  return [...results.values()];
}

async function queryRagV2ByEmbedding(
  embeddingVec: number[],
  options: VectorSearchOptions,
  indexBuildId: string,
  signal: AbortSignal
): Promise<RetrievedArticle[]> {
  const limit = options.limit ?? 10;
  const category = options.category ?? null;
  const startDate = options.startDate ?? null;
  const endDate = options.endDate ?? null;
  const onlyWithImages = options.onlyWithImages ?? false;
  const vecStr = `[${embeddingVec.join(",")}]`;
  const evidencePerArticle = onlyWithImages ? 2 : 3;

  // Runs under the caller's single runWithDbTimeout budget (shared with the
  // schema probe and build-readiness validation) — no nested timeout here.
  if (onlyWithImages) {
    const [, , rows] = await sql.transaction(
      [
        sql`SET LOCAL hnsw.ef_search = 100`,
        sql`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`,
        sql`
        WITH image_evidence AS (
          SELECT a.id, a.edition_date, a.category, a.headline, a.summary,
                 a.byline, a.body_plain, a.image_urls, a.image_captions,
                 i.image_url AS matched_image_url,
                 i.caption AS matched_caption,
                 (i.embedding_1024 <=> ${vecStr}::vector) AS evidence_distance,
                 MIN(i.embedding_1024 <=> ${vecStr}::vector)
                   OVER (PARTITION BY i.article_id) AS article_distance,
                 ROW_NUMBER() OVER (
                   PARTITION BY i.article_id
                   ORDER BY i.embedding_1024 <=> ${vecStr}::vector, i.image_index
                 ) AS evidence_rank
          FROM article_images i
          JOIN articles a ON a.id = i.article_id
          WHERE i.embedding_1024 IS NOT NULL
            AND i.index_build_id = ${indexBuildId}
            AND i.embedding_model = ${RAG_IMAGE_EMBEDDING_MODEL}
            AND i.embedding_input_version = ${RAG_IMAGE_EMBEDDING_INPUT_VERSION}
            AND (${category}::text IS NULL OR a.category = ${category})
            AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
            AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
        ), ranked_articles AS (
          SELECT id, MIN(article_distance) AS article_distance
          FROM image_evidence
          GROUP BY id
          ORDER BY article_distance
          LIMIT ${limit}
        )
        SELECT e.id, e.edition_date, e.category, e.headline, e.summary,
               e.byline, e.body_plain, e.image_urls, e.image_captions,
               e.matched_image_url, e.matched_caption,
               r.article_distance AS distance
        FROM ranked_articles r
        JOIN image_evidence e ON e.id = r.id
        WHERE e.evidence_rank <= ${evidencePerArticle}
        ORDER BY r.article_distance, e.evidence_rank
      `,
      ],
      { readOnly: true, fetchOptions: { signal } }
    );
    return aggregateEvidenceRows(rows, "vector", limit);
  }

  // Month-stratified variant: rank articles (month_rank, distance) so the
  // best article of every month in range precedes any month's second-best.
  const rankedArticlesSql = options.temporalStratify
    ? sql`
      WITH chunk_evidence AS (
        SELECT a.id, a.edition_date, a.category, a.headline, a.summary,
               a.byline, a.body_plain, a.image_urls, a.image_captions,
               c.chunk_text,
               (c.embedding_1024 <=> ${vecStr}::vector) AS evidence_distance,
               MIN(c.embedding_1024 <=> ${vecStr}::vector)
                 OVER (PARTITION BY c.article_id) AS article_distance,
               ROW_NUMBER() OVER (
                 PARTITION BY c.article_id
                 ORDER BY c.embedding_1024 <=> ${vecStr}::vector, c.chunk_index
               ) AS evidence_rank
        FROM article_chunks c
        JOIN articles a ON a.id = c.article_id
        WHERE c.embedding_1024 IS NOT NULL
          AND c.index_build_id = ${indexBuildId}
          AND c.embedding_model = ${RAG_EMBEDDING_MODEL}
          AND c.embedding_input_version = ${RAG_TEXT_EMBEDDING_INPUT_VERSION}
          AND (${category}::text IS NULL OR a.category = ${category})
          AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
          AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
      ), article_months AS (
        SELECT id, MIN(article_distance) AS article_distance,
               left(MIN(edition_date), 7) AS month
        FROM chunk_evidence
        GROUP BY id
      ), ranked_articles AS (
        SELECT id, article_distance
        FROM (
          SELECT id, article_distance,
                 ROW_NUMBER() OVER (
                   PARTITION BY month ORDER BY article_distance
                 ) AS month_rank
          FROM article_months
        ) m
        ORDER BY month_rank, article_distance
        LIMIT ${limit}
      )
      SELECT e.id, e.edition_date, e.category, e.headline, e.summary,
             e.byline, e.body_plain, e.image_urls, e.image_captions,
             e.chunk_text, r.article_distance AS distance
      FROM ranked_articles r
      JOIN chunk_evidence e ON e.id = r.id
      WHERE e.evidence_rank <= ${evidencePerArticle}
      ORDER BY r.article_distance, e.evidence_rank
    `
    : sql`
      WITH chunk_evidence AS (
        SELECT a.id, a.edition_date, a.category, a.headline, a.summary,
               a.byline, a.body_plain, a.image_urls, a.image_captions,
               c.chunk_text,
               (c.embedding_1024 <=> ${vecStr}::vector) AS evidence_distance,
               MIN(c.embedding_1024 <=> ${vecStr}::vector)
                 OVER (PARTITION BY c.article_id) AS article_distance,
               ROW_NUMBER() OVER (
                 PARTITION BY c.article_id
                 ORDER BY c.embedding_1024 <=> ${vecStr}::vector, c.chunk_index
               ) AS evidence_rank
        FROM article_chunks c
        JOIN articles a ON a.id = c.article_id
        WHERE c.embedding_1024 IS NOT NULL
          AND c.index_build_id = ${indexBuildId}
          AND c.embedding_model = ${RAG_EMBEDDING_MODEL}
          AND c.embedding_input_version = ${RAG_TEXT_EMBEDDING_INPUT_VERSION}
          AND (${category}::text IS NULL OR a.category = ${category})
          AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
          AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
      ), ranked_articles AS (
        SELECT id, MIN(article_distance) AS article_distance
        FROM chunk_evidence
        GROUP BY id
        ORDER BY article_distance
        LIMIT ${limit}
      )
      SELECT e.id, e.edition_date, e.category, e.headline, e.summary,
             e.byline, e.body_plain, e.image_urls, e.image_captions,
             e.chunk_text, r.article_distance AS distance
      FROM ranked_articles r
      JOIN chunk_evidence e ON e.id = r.id
      WHERE e.evidence_rank <= ${evidencePerArticle}
      ORDER BY r.article_distance, e.evidence_rank
    `;

  const [, , rows] = await sql.transaction(
    [
      sql`SET LOCAL hnsw.ef_search = 100`,
      sql`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`,
      rankedArticlesSql,
    ],
    { readOnly: true, fetchOptions: { signal } }
  );
  return aggregateEvidenceRows(rows, "vector", limit);
}

/** Retrieve articles using the serving build's chunk vectors. */
export async function queryArticlesByEmbedding(
  embeddingVec: number[],
  options: VectorSearchOptions = {}
): Promise<RetrievedArticle[]> {
  const timeoutMs = options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS;
  if (options.signal?.aborted) {
    throw new DbTimeoutError("queryArticlesByEmbedding", timeoutMs);
  }
  await loadServingPointer();
  // One shared budget for the schema probe, build-readiness validation, AND
  // the vector query — mirroring searchArticlesForRag. Sequential wrappers
  // would let the versioned leg burn up to 3× timeoutMs right after a cold
  // start or probe-cache expiry, starving the whole request's deadline.
  return runWithDbTimeout(
    "queryArticlesByEmbedding.v2",
    async (signal) => {
      if (!(await hasRagV2Tables(signal))) {
        throw new Error(
          "Versioned RAG retrieval was selected, but its required tables are unavailable."
        );
      }
      const indexBuildId = await assertConfiguredIndexBuildReady(signal);
      return queryRagV2ByEmbedding(embeddingVec, options, indexBuildId, signal);
    },
    timeoutMs,
    options.signal
  );
}

/**
 * Deterministic article-level Reciprocal Rank Fusion. Kept pure so the
 * retrieval service and evaluation harness can inspect each raw signal before
 * fusion without issuing duplicate database queries.
 */
export function fuseArticleResults(
  vectorResults: RetrievedArticle[],
  ftsResults: RetrievedArticle[],
  options: { limit: number; vectorWeight: number }
): RetrievedArticle[] {
  const vectorWeight = options.vectorWeight;
  const ftsWeight = 1 - vectorWeight;

  // Reciprocal Rank Fusion (RRF): score = sum(weight / (k + rank))
  // Standard RRF uses 1-indexed rank, so rank 1 scores weight/(k+1).
  // K=40 (vs standard 60) gives better rank differentiation for our small corpus.
  const RRF_K = 40;
  const scoreMap = new Map<string, { score: number; article: RetrievedArticle }>();

  // Score vector results (i+1 → 1-indexed rank)
  for (let i = 0; i < vectorResults.length; i++) {
    const article = vectorResults[i];
    const rrfScore = vectorWeight / (RRF_K + i + 1);
    scoreMap.set(article.id, { score: rrfScore, article });
  }

  // Score FTS results and merge (i+1 → 1-indexed rank)
  for (let i = 0; i < ftsResults.length; i++) {
    const article = ftsResults[i];
    const rrfScore = ftsWeight / (RRF_K + i + 1);
    const existing = scoreMap.get(article.id);
    if (existing) {
      existing.score += rrfScore;
      const passages = [
        ...(existing.article.matchedPassages ?? []),
        ...(article.matchedPassages ?? []),
      ].filter((passage, index, all) => all.indexOf(passage) === index);
      existing.article = {
        ...existing.article,
        source: "both",
        matchedPassages: passages,
      };
    } else {
      scoreMap.set(article.id, { score: rrfScore, article });
    }
  }

  // Sort by fused score (descending) and return top-K
  return Array.from(scoreMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, options.limit)
    .map((entry) => entry.article);
}

/**
 * FTS search that returns retrieval-local passages with article metadata.
 */
export interface SearchArticlesForRagOptions {
  limit?: number;
  category?: string;
  startDate?: string;
  endDate?: string;
  onlyWithImages?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function searchArticlesForRag(
  query: string,
  options: SearchArticlesForRagOptions = {}
): Promise<RetrievedArticle[]> {
  const limit = options.limit ?? 20;
  const category = options.category ?? null;
  const startDate = options.startDate ?? null;
  const endDate = options.endDate ?? null;
  const onlyWithImages = options.onlyWithImages ?? false;
  const timeoutMs = options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS;

  return runWithDbTimeout(
    "searchArticlesForRag",
    async (signal) => {
      await loadServingPointer();
      if (!(await hasRagV2Tables(signal))) {
        throw new Error(
          "Versioned RAG retrieval was selected, but its required tables are unavailable."
        );
      }
      const indexBuildId = await assertConfiguredIndexBuildReady(signal);
      const evidencePerArticle = 3;
      const [rows] = await sql.transaction(
        [
          sql`
          WITH query AS (
            SELECT websearch_to_tsquery('english', ${query}) AS value
          ), article_matches AS (
            SELECT a.id, a.edition_date, a.category, a.headline, a.summary,
                   a.byline, a.body_plain, a.image_urls, a.image_captions,
                   ts_headline(
                     'english', a.body_plain, q.value,
                     'MaxFragments=2, MinWords=15, MaxWords=55'
                   ) AS chunk_text,
                   NULL::text AS matched_caption,
                   NULL::text AS matched_image_url,
                   ts_rank_cd(a.search_vector, q.value, 1) AS evidence_score,
                   0 AS evidence_position,
                   1 AS evidence_type
            FROM articles a
            CROSS JOIN query q
            WHERE a.search_vector @@ q.value
              AND EXISTS (
                SELECT 1 FROM article_chunks indexed
                WHERE indexed.article_id = a.id
                  AND indexed.index_build_id = ${indexBuildId}
              )
              AND (${category}::text IS NULL OR a.category = ${category})
              AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
              AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
              AND (${onlyWithImages}::boolean = false OR jsonb_array_length(a.image_urls) > 0)
          ), chunk_matches AS (
            SELECT a.id, a.edition_date, a.category, a.headline, a.summary,
                   a.byline, a.body_plain, a.image_urls, a.image_captions,
                   c.chunk_text,
                   NULL::text AS matched_caption,
                   NULL::text AS matched_image_url,
                   ts_rank_cd(c.search_vector, q.value, 1) AS evidence_score,
                   c.chunk_index AS evidence_position,
                   2 AS evidence_type
            FROM article_chunks c
            JOIN articles a ON a.id = c.article_id
            CROSS JOIN query q
            WHERE c.search_vector @@ q.value
              AND c.index_build_id = ${indexBuildId}
              AND (${category}::text IS NULL OR a.category = ${category})
              AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
              AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
              AND (${onlyWithImages}::boolean = false OR jsonb_array_length(a.image_urls) > 0)
          ), caption_matches AS (
            SELECT a.id, a.edition_date, a.category, a.headline, a.summary,
                   a.byline, a.body_plain, a.image_urls, a.image_captions,
                   NULL::text AS chunk_text,
                   i.caption AS matched_caption,
                   i.image_url AS matched_image_url,
                   ts_rank_cd(
                     to_tsvector('english', coalesce(i.caption, '')),
                     q.value,
                     1
                   ) AS evidence_score,
                   i.image_index AS evidence_position,
                   3 AS evidence_type
            FROM article_images i
            JOIN articles a ON a.id = i.article_id
            CROSS JOIN query q
            WHERE to_tsvector('english', coalesce(i.caption, '')) @@ q.value
              AND i.index_build_id = ${indexBuildId}
              AND (${category}::text IS NULL OR a.category = ${category})
              AND (${startDate}::text IS NULL OR a.edition_date >= ${startDate})
              AND (${endDate}::text IS NULL OR a.edition_date <= ${endDate})
              AND (${onlyWithImages}::boolean = false OR jsonb_array_length(a.image_urls) > 0)
          ), all_evidence AS (
            SELECT * FROM article_matches
            UNION ALL
            SELECT * FROM chunk_matches
            UNION ALL
            SELECT * FROM caption_matches
          ), ranked_evidence AS (
            SELECT e.*,
                   MAX(e.evidence_score) OVER (PARTITION BY e.id) AS article_rank,
                   ROW_NUMBER() OVER (
                     PARTITION BY e.id
                     ORDER BY e.evidence_score DESC,
                              e.evidence_type,
                              e.evidence_position
                   ) AS evidence_rank
            FROM all_evidence e
          ), ranked_articles AS (
            SELECT id, MAX(article_rank) AS article_rank
            FROM ranked_evidence
            GROUP BY id
            ORDER BY article_rank DESC, id
            LIMIT ${limit}
          )
          SELECT e.id, e.edition_date, e.category, e.headline, e.summary,
                 e.byline, e.body_plain, e.image_urls, e.image_captions,
                 e.chunk_text, e.matched_caption, e.matched_image_url,
                 r.article_rank AS rank
          FROM ranked_articles r
          JOIN ranked_evidence e ON e.id = r.id
          WHERE e.evidence_rank <= ${evidencePerArticle}
          ORDER BY r.article_rank DESC, r.id, e.evidence_rank
        `,
        ],
        { readOnly: true, fetchOptions: { signal } }
      );
      return aggregateEvidenceRows(rows, "fts", limit);
    },
    timeoutMs,
    options.signal
  );
}

export interface SessionArticleMeta {
  id: string;
  headline: string;
  editionDate: string;
  category: string;
  summary: string;
  byline: string | null;
  bodySnippet: string;
  imageUrls: string[];
  imageCaptions: (string | null)[];
}

export async function fetchArticleForRag(
  articleId: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<RetrievedArticle | null> {
  const timeoutMs = options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS;
  return runWithDbTimeout(
    "fetchArticleForRag",
    async (signal) => {
      const [rows] = await sql.transaction(
        [
          sql`
          SELECT id, edition_date, category, headline, summary, byline,
                 body_plain, image_urls, image_captions
          FROM articles WHERE id = ${articleId}
        `,
        ],
        { readOnly: true, fetchOptions: { signal } }
      );
      if (rows.length === 0) return null;
      return retrievedFromRow(rows[0], "fts");
    },
    timeoutMs,
    options.signal
  );
}

const SESSION_ARTICLES_TIMEOUT_MS = 5_000;

/**
 * Batch-fetch article metadata by id for the /api/ask/session hydration
 * path. Returns a Map keyed by article id so callers can reassemble
 * per-turn sourceArticles without duplicating rows. Missing ids are
 * silently dropped (the article may have been deleted since the turn
 * was recorded).
 *
 * Raced against a timer like every other request-path query: this runs
 * twice per hydrate, and an un-raced Neon call leaves an orphaned query
 * running server-side while the route waits forever. Callers degrade to
 * snapshot-only sources on DbTimeoutError.
 */
export async function fetchArticlesByIds(
  ids: string[],
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<Map<string, SessionArticleMeta>> {
  if (ids.length === 0) return new Map();
  return runWithDbTimeout(
    "fetchArticlesByIds",
    async (signal) => {
      const rows = (await sql.query(
        `SELECT id, edition_date, category, headline, summary, byline, body_plain, image_urls, image_captions
    FROM articles
         WHERE id = ANY($1)`,
        [ids],
        { fetchOptions: { signal } }
      )) as Array<{
        id: string;
        edition_date: string;
        category: string;
        headline: string;
        summary: string;
        byline: string | null;
        body_plain: string | null;
        image_urls: string[] | null;
        image_captions: (string | null)[] | null;
      }>;
      const map = new Map<string, SessionArticleMeta>();
      for (const r of rows) {
        const body = r.body_plain ?? "";
        map.set(r.id, {
          id: r.id,
          headline: r.headline,
          editionDate: r.edition_date,
          category: r.category,
          summary: r.summary,
          byline: cleanByline(r.byline),
          bodySnippet: body.slice(0, 300) + (body.length > 300 ? "\u2026" : ""),
          imageUrls: r.image_urls ?? [],
          imageCaptions: r.image_captions ?? [],
        });
      }
      return map;
    },
    options.timeoutMs ?? SESSION_ARTICLES_TIMEOUT_MS,
    options.signal
  );
}

// ─── Structured archive lookups ──────────────────────────────────
// Similarity search is the wrong instrument for "what was in this issue",
// "what happened that year" and "how often": these answer from the edition
// table's own columns (date, page, position) instead.

/** An article with where it sat in its issue. */
export interface PlacedArticle extends RetrievedArticle {
  page: number;
  position: number;
  isHero: boolean;
}

interface PlacedRow extends RagResultRow {
  page?: number | string | null;
  position?: number | string | null;
  is_hero?: boolean | null;
}

function placedFromRow(row: PlacedRow): PlacedArticle {
  return {
    ...retrievedFromRow(row, "fts"),
    page: Number(row.page ?? 0),
    position: Number(row.position ?? 0),
    isHero: row.is_hero === true,
  };
}

/** How far from a named date an issue may be and still count as that issue. */
const EDITION_LOOKUP_WINDOW_DAYS = 14;

/**
 * The issue a question names, or the nearest one within two weeks, with
 * every article in page order (the lead story first on each page). Null when
 * no issue is that close.
 */
export async function fetchEditionArticles(
  date: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<{ editionDate: string; articles: PlacedArticle[] } | null> {
  return runWithDbTimeout(
    "fetchEditionArticles",
    async (signal) => {
      const rows = (await sql.query(
        `WITH target AS (
           SELECT edition_date
             FROM articles
            WHERE edition_date BETWEEN ($1::date - $2::int)::text AND ($1::date + $2::int)::text
            GROUP BY edition_date
            ORDER BY abs(edition_date::date - $1::date), edition_date
            LIMIT 1
         )
         SELECT a.id, a.edition_date, a.category, a.headline, a.summary, a.byline,
                a.body_plain, a.image_urls, a.image_captions, a.page, a.position, a.is_hero
           FROM articles a
           JOIN target t ON t.edition_date = a.edition_date
          ORDER BY a.page, a.is_hero DESC, a.position, a.id`,
        [date, EDITION_LOOKUP_WINDOW_DAYS],
        { fetchOptions: { signal } }
      )) as PlacedRow[];
      if (rows.length === 0) return null;
      return { editionDate: rows[0].edition_date ?? date, articles: rows.map(placedFromRow) };
    },
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
}

/**
 * Front-page articles of every issue in a span, lead story first, at most
 * `perEdition` from each issue. What a year actually led with is a better
 * overview than whatever happens to sit nearest a vague query.
 */
export async function fetchFrontPageArticles(
  options: {
    startDate: string;
    endDate: string;
    perEdition: number;
    category?: string;
    /** Only articles with photographs. */
    withImages?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<PlacedArticle[]> {
  return runWithDbTimeout(
    "fetchFrontPageArticles",
    async (signal) => {
      const rows = (await sql.query(
        `WITH ranked AS (
           SELECT a.id, a.edition_date, a.category, a.headline, a.summary, a.byline,
                  a.body_plain, a.image_urls, a.image_captions, a.page, a.position, a.is_hero,
                  ROW_NUMBER() OVER (
                    PARTITION BY a.edition_date ORDER BY a.is_hero DESC, a.position, a.id
                  ) AS edition_rank
             FROM articles a
            WHERE a.page = 1
              AND a.edition_date >= $1 AND a.edition_date <= $2
              AND ($4::text IS NULL OR a.category = $4)
              AND ($5::boolean = false OR jsonb_array_length(a.image_urls) > 0)
         )
         SELECT * FROM ranked
          WHERE edition_rank <= $3
          ORDER BY edition_date, edition_rank`,
        [
          options.startDate,
          options.endDate,
          options.perEdition,
          options.category ?? null,
          options.withImages ?? false,
        ],
        { fetchOptions: { signal } }
      )) as PlacedRow[];
      return rows.map(placedFromRow);
    },
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
}

/** Headlines on a class's arrival, in the fall of its first year. */
const ARRIVAL_HEADLINE = "\\m(orientation|freshm|new students|first-year|incoming)";
/** Headlines on its commencement, in the spring of its last. */
const COMMENCEMENT_HEADLINE = "\\m(commencement|graduation|baccalaureate)";

/**
 * A class's own stories, which the lead stories of its years seldom are:
 * any naming the class, and headlines on its arrival and its commencement.
 * Headlines, not text: "freshman" and "graduates" in article text matched
 * sports and staff news.
 */
export async function fetchClassStories(options: {
  classYear: number;
  limit: number;
  category?: string;
  /** Only articles with photographs. */
  withImages?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<PlacedArticle[]> {
  const year = options.classYear;
  return runWithDbTimeout(
    "fetchClassStories",
    async (signal) => {
      const rows = (await sql.query(
        `SELECT a.id, a.edition_date, a.category, a.headline, a.summary, a.byline,
                a.body_plain, a.image_urls, a.image_captions, a.page, a.position, a.is_hero
           FROM articles a
          WHERE ((a.edition_date BETWEEN $1 AND $2
                  AND a.search_vector @@ websearch_to_tsquery('english', $3))
              OR (a.edition_date BETWEEN $4 AND $5 AND a.headline ~* $6)
              OR (a.edition_date BETWEEN $7 AND $2 AND a.headline ~* $8))
            AND ($9::text IS NULL OR a.category = $9)
            AND ($10::boolean = false OR jsonb_array_length(a.image_urls) > 0)
          ORDER BY a.edition_date, a.page, a.position, a.id
          LIMIT $11`,
        [
          // Named from its acceptance, the spring before it arrives.
          `${year - 4}-01-01`,
          `${year}-06-30`,
          `"class of ${year}" or "class of ${String(year).slice(2)}"`,
          `${year - 4}-08-01`,
          `${year - 4}-10-31`,
          ARRIVAL_HEADLINE,
          `${year}-01-01`,
          COMMENCEMENT_HEADLINE,
          options.category ?? null,
          options.withImages ?? false,
          options.limit,
        ],
        { fetchOptions: { signal } }
      )) as PlacedRow[];
      return rows.map(placedFromRow);
    },
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
}

export interface YearMentionCount {
  year: string;
  /** Articles whose text matches the keyword query. */
  matchingArticles: number;
  /** Every article that year, so a count can be read against how much survives. */
  articles: number;
  editions: number;
}

/**
 * Whole-word patterns a counted article must also match. The English stemmer
 * folds "parking" into "park" and "housing" into "hous", so a stemmed match
 * alone counted every park and house. Each keyword must appear as itself or
 * its plural; a query with OR keeps the stemmed match only.
 */
export function countWordPatterns(ftsQuery: string): string[] {
  const words = ftsQuery
    .toLowerCase()
    .replace(/["()]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !word.startsWith("-"));
  if (words.includes("or")) return [];
  const keywords = words
    .map((word) => word.replace(/'s$/, "").replace(/[^a-z0-9']/g, ""))
    .filter((word) => word.length > 1);
  return [...new Set(keywords)].map((word) => {
    const forms = new Set([word]);
    if (word.endsWith("ies")) forms.add(`${word.slice(0, -3)}y`);
    else if (/[^aeiou]y$/.test(word)) forms.add(`${word.slice(0, -1)}ies`);
    else if (/[^siu]s$/.test(word)) forms.add(word.slice(0, -1));
    else if (!word.endsWith("s")) forms.add(`${word}s`);
    return `\\m(${[...forms].join("|")})\\M`;
  });
}

/**
 * How many articles each year match a keyword query: a computed answer to
 * "how often" and "when most" questions that a sample of ten retrieved
 * articles cannot give. Years with no issue at all are absent.
 */
export async function countMentionsByYear(
  ftsQuery: string,
  options: {
    startDate?: string;
    endDate?: string;
    category?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<YearMentionCount[]> {
  return runWithDbTimeout(
    "countMentionsByYear",
    async (signal) => {
      const rows = (await sql.query(
        `WITH q AS (SELECT websearch_to_tsquery('english', $1) AS value)
         SELECT left(a.edition_date, 4) AS year,
                COUNT(*) FILTER (
                  WHERE a.search_vector @@ q.value
                    AND NOT EXISTS (
                      SELECT 1 FROM unnest($5::text[]) AS p(pattern)
                       WHERE concat_ws(' ', a.headline, a.body_plain) !~* p.pattern
                    )
                )::int AS matching_articles,
                COUNT(*)::int AS articles,
                COUNT(DISTINCT a.edition_date)::int AS editions
           FROM articles a CROSS JOIN q
          WHERE ($2::text IS NULL OR a.edition_date >= $2)
            AND ($3::text IS NULL OR a.edition_date <= $3)
            AND ($4::text IS NULL OR a.category = $4)
          GROUP BY 1
          ORDER BY 1`,
        [
          ftsQuery,
          options.startDate ?? null,
          options.endDate ?? null,
          options.category ?? null,
          countWordPatterns(ftsQuery),
        ],
        { fetchOptions: { signal } }
      )) as Array<{
        year: string;
        matching_articles: number;
        articles: number;
        editions: number;
      }>;
      return rows.map((row) => ({
        year: row.year,
        matchingArticles: Number(row.matching_articles),
        articles: Number(row.articles),
        editions: Number(row.editions),
      }));
    },
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
}

export interface DecadeTimeline {
  /** "1960s". */
  decade: string;
  /** Articles whose text matches the keyword query. */
  articles: number;
  /** Of those, the ones that carry photographs. */
  withPhotos: number;
  firstDate: string;
  lastDate: string;
  firstPhotoDate: string | null;
  lastPhotoDate: string | null;
}

/**
 * When the archive's articles on a topic ran, decade by decade, over every
 * article rather than the handful the writer reads: the facts behind "first",
 * "last", "from 1963 to 2001" and "only". Matches the keyword query the way
 * countMentionsByYear does, whole words included.
 */
export async function topicTimeline(
  ftsQuery: string,
  options: {
    startDate?: string;
    endDate?: string;
    category?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<DecadeTimeline[]> {
  return runWithDbTimeout(
    "topicTimeline",
    async (signal) => {
      const rows = (await sql.query(
        `WITH q AS (SELECT websearch_to_tsquery('english', $1) AS value),
         m AS (
           SELECT a.edition_date,
                  jsonb_array_length(coalesce(a.image_urls, '[]'::jsonb)) > 0 AS has_photo
             FROM articles a CROSS JOIN q
            WHERE a.search_vector @@ q.value
              AND ($2::text IS NULL OR a.edition_date >= $2)
              AND ($3::text IS NULL OR a.edition_date <= $3)
              AND ($4::text IS NULL OR a.category = $4)
              AND NOT EXISTS (
                SELECT 1 FROM unnest($5::text[]) AS p(pattern)
                 WHERE concat_ws(' ', a.headline, a.body_plain) !~* p.pattern
              )
         )
         SELECT left(edition_date, 3) || '0s' AS decade,
                COUNT(*)::int AS articles,
                COUNT(*) FILTER (WHERE has_photo)::int AS with_photos,
                MIN(edition_date) AS first_date,
                MAX(edition_date) AS last_date,
                MIN(edition_date) FILTER (WHERE has_photo) AS first_photo,
                MAX(edition_date) FILTER (WHERE has_photo) AS last_photo
           FROM m
          GROUP BY 1
          ORDER BY 1`,
        [
          ftsQuery,
          options.startDate ?? null,
          options.endDate ?? null,
          options.category ?? null,
          countWordPatterns(ftsQuery),
        ],
        { fetchOptions: { signal } }
      )) as Array<{
        decade: string;
        articles: number;
        with_photos: number;
        first_date: string;
        last_date: string;
        first_photo: string | null;
        last_photo: string | null;
      }>;
      return rows.map((row) => ({
        decade: row.decade,
        articles: Number(row.articles),
        withPhotos: Number(row.with_photos),
        firstDate: row.first_date,
        lastDate: row.last_date,
        firstPhotoDate: row.first_photo,
        lastPhotoDate: row.last_photo,
      }));
    },
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
}

export interface PeriodHoldings {
  startDate: string;
  endDate: string;
  editionCount: number;
  articleCount: number;
  /** Every issue date in the period, when there are few enough to name. */
  editionDates?: string[];
}

/** At or below this many issues, a period's holdings are named date by date. */
const NAMEABLE_EDITIONS = 6;

/**
 * What the served index holds for each period: the facts behind "the archive
 * has two 1969 issues, January and April". Counted the same way as
 * `queryArchiveCoverage`, so the answer and the coverage note agree.
 */
export async function queryPeriodHoldings(
  periods: ReadonlyArray<{ startDate: string; endDate: string }>,
  options: { category?: string; signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<PeriodHoldings[]> {
  if (periods.length === 0) return [];
  return runWithDbTimeout(
    "queryPeriodHoldings",
    async (signal) => {
      await loadServingPointer();
      const indexBuildId = await assertConfiguredIndexBuildReady(signal);
      const rows = (await sql.query(
        `WITH periods AS (
           SELECT p.start_date, p.end_date, p.idx
             FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS p(start_date, end_date, idx)
         ), indexed AS (
           SELECT a.id, a.edition_date
             FROM articles a
            WHERE ($3::text IS NULL OR a.category = $3)
              AND (
                EXISTS (SELECT 1 FROM article_chunks c
                         WHERE c.article_id = a.id AND c.index_build_id = $4)
                OR EXISTS (SELECT 1 FROM article_images i
                            WHERE i.article_id = a.id AND i.index_build_id = $4)
              )
         )
         SELECT p.idx,
                COUNT(DISTINCT i.edition_date)::int AS edition_count,
                COUNT(i.id)::int AS article_count,
                array_agg(DISTINCT i.edition_date ORDER BY i.edition_date)
                  FILTER (WHERE i.edition_date IS NOT NULL) AS edition_dates
           FROM periods p
           LEFT JOIN indexed i ON i.edition_date >= p.start_date AND i.edition_date <= p.end_date
          GROUP BY p.idx
          ORDER BY p.idx`,
        [
          periods.map((period) => period.startDate),
          periods.map((period) => period.endDate),
          options.category ?? null,
          indexBuildId,
        ],
        { fetchOptions: { signal } }
      )) as Array<{
        idx: number | string;
        edition_count: number;
        article_count: number;
        edition_dates: string[] | null;
      }>;
      return periods.map((period, index) => {
        const row = rows.find((candidate) => Number(candidate.idx) === index + 1);
        const editionCount = Number(row?.edition_count ?? 0);
        const dates = row?.edition_dates ?? [];
        return {
          startDate: period.startDate,
          endDate: period.endDate,
          editionCount,
          articleCount: Number(row?.article_count ?? 0),
          ...(editionCount > 0 && editionCount <= NAMEABLE_EDITIONS
            ? { editionDates: dates }
            : {}),
        };
      });
    },
    options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS,
    options.signal
  );
}

let trigramIndexAvailable: { value: boolean; checkedAt: number } | null = null;

async function hasTrigramIndex(signal: AbortSignal): Promise<boolean> {
  if (
    trigramIndexAvailable !== null &&
    Date.now() - trigramIndexAvailable.checkedAt < RAG_SCHEMA_PROBE_TTL_MS
  ) {
    return trigramIndexAvailable.value;
  }
  const rows = await sql.query(
    "SELECT to_regclass('public.articles_body_trgm_idx') IS NOT NULL AS ready",
    [],
    { fetchOptions: { signal } }
  );
  const value = Boolean(rows[0]?.ready);
  trigramIndexAvailable = { value, checkedAt: Date.now() };
  return value;
}

/**
 * Typo-tolerant keyword search for when exact matching finds almost nothing:
 * OCR spells names and places wrong often enough ("Wes1eyan", "Flernming")
 * that an exact term can miss the one article about it. Uses pg_trgm word
 * similarity over the article body; returns nothing until migration 0017 has
 * built its index, so it is safe to call before that.
 */
export async function searchArticlesFuzzy(
  query: string,
  options: SearchArticlesForRagOptions = {}
): Promise<RetrievedArticle[]> {
  const limit = options.limit ?? 10;
  const timeoutMs = options.timeoutMs ?? HYBRID_SEARCH_TIMEOUT_MS;
  return runWithDbTimeout(
    "searchArticlesFuzzy",
    async (signal) => {
      if (!(await hasTrigramIndex(signal))) return [];
      await loadServingPointer();
      const indexBuildId = await assertConfiguredIndexBuildReady(signal);
      const [, rows] = await sql.transaction(
        [
          sql`SET LOCAL pg_trgm.word_similarity_threshold = 0.55`,
          sql`
          SELECT a.id, a.edition_date, a.category, a.headline, a.summary, a.byline,
                 a.body_plain, a.image_urls, a.image_captions,
                 word_similarity(${query}, a.body_plain) AS rank
            FROM articles a
           WHERE ${query} <% a.body_plain
             AND EXISTS (
               SELECT 1 FROM article_chunks indexed
                WHERE indexed.article_id = a.id AND indexed.index_build_id = ${indexBuildId}
             )
             AND (${options.category ?? null}::text IS NULL OR a.category = ${options.category ?? null})
             AND (${options.startDate ?? null}::text IS NULL OR a.edition_date >= ${options.startDate ?? null})
             AND (${options.endDate ?? null}::text IS NULL OR a.edition_date <= ${options.endDate ?? null})
             AND (${options.onlyWithImages ?? false}::boolean = false OR jsonb_array_length(a.image_urls) > 0)
           ORDER BY rank DESC, a.id
           LIMIT ${limit}
        `,
        ],
        { readOnly: true, fetchOptions: { signal } }
      );
      return (rows as RagResultRow[]).map((row) => retrievedFromRow(row, "fts"));
    },
    timeoutMs,
    options.signal
  );
}
