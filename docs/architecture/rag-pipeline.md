# RAG Pipeline — Ask the Archive

This document describes the `/api/ask` pipeline and the versioned RAG-v2 index it retrieves from. That index was validated and then activated on 2026-08-03: production runs `RAG_RETRIEVAL_MODE=versioned` against one explicit build, and `legacy` is retained only as an escape hatch (see [Legacy cutover behavior](#legacy-cutover-behavior) for what it actually serves now). OCR is intentionally out of scope; see `ocr-pipeline.md` for that system.

## Core decisions

| Work                                       | Model                                   | Effort          | Output                       |
| ------------------------------------------ | --------------------------------------- | --------------- | ---------------------------- |
| Planning (question type, periods, queries) | `claude-haiku-5-5`                      | low, no thinking | Structured JSON              |
| Ranking candidates                         | Voyage `rerank-3`                       | N/A             | 0–1 relevance per article    |
| Ranking fallback (Voyage unavailable)      | `claude-haiku-5-5`                      | low             | Structured JSON, 0–10 scores |
| Writing the answer                         | `claude-sonnet-5-5` (`RAG_ANSWER_PROFILE`) | medium        | Text with Citations API citations |
| Follow-up suggestions                      | `claude-haiku-5-5`                      | low, no thinking | Structured JSON              |
| Prepared answers and their claim check     | `claude-opus-5-5`, Message Batches API  | high            | Text / structured JSON       |
| Text and photo embeddings                  | `voyage-context-4`, `voyage-multimodal-3.5` | N/A         | 1024-dimensional vectors     |

`RAG_ANSWER_PROFILE` selects the writer: `sonnet-medium` (default), `sonnet-low` or `haiku-high`. The model and effort configuration lives in `src/lib/rag-model-config.ts`. `RAG_PIPELINE_VERSION` is part of the retrieval identity and must equal the active build's `pipeline_version`; bumping it without a new index build fails every versioned retrieval.

## Request flow

`POST /api/ask` supports JSON and Server-Sent Events (`?stream=1`). Both apply input validation, the daily cost guard, a 55-second global deadline and session history; rate limiting runs earlier, in `middleware.ts`. Only JSON dedups identical in-flight requests. The UI uses SSE; JSON serves the evaluation harness. The route (`src/app/api/ask/route.ts`) does only that; every question runs `runAskPipeline` in `src/lib/ask-pipeline.ts`, which yields events the route forwards:

```text
question
  ├─ prepared answer for this question on the served build? → play it back (first turn, no filters, not a regenerate)
  └─ plan (Haiku) ∥ search of the reader's own words
       ├─ edition  → that issue's articles in page order (nearest issue within 14 days)
       ├─ overview → front-page lead stories of each issue, for spans of 5 years or fewer
       │             (a class year adds the class's own stories, and reads its issues even for photos)
       └─ otherwise → search each period → one rank of the whole pool → per-period quotas
            └─ write with citations (Sonnet) ∥ follow-up suggestions (Haiku)
```

Stage events mark the start of a step: `reformulate`, `retrieve` (with the issue date for an edition question), `rerank` (with "N articles, 1950s to 2000s"), `generate`. The chosen articles go out as a `metadata` event before the writer starts.

The planner returns:

- `embeddingQuery` / `ftsQuery`: an era-aware semantic query, and 1–3 essential keywords for PostgreSQL full-text search;
- `mode`: `text` or `visual`;
- `questionType`: `lookup`, `broad`, `count`, `edition` or `overview` (`complexity` is derived from it);
- `coverageIntent`: `none`, `absence`, `count`, or `exhaustive`;
- `startDate` / `endDate`: filters only from years the question states. A class year is set in code, not by the planner, which gave "the class of 1985" 1981–1985 or 1982–1985 by turns: `withClassYear` reads "class of 1989", "class of '89" or "class of 89" from the question (or from the rewritten query in a follow-up) and spans August of the class's first year to June of its last, recording `classYear`. A question that also names other years ("its 1995 reunion") keeps the planner's span;
- `periods`: for explicit comparisons, up to three spans;
- `impliedStartDate` / `impliedEndDate`: a span the question implies without stating it ("after Title IX"), which picks the decades searched but never filters;
- `editionDate`: the issue an `edition` question names;
- `facets`: up to three sub-topic searches (for "praise and criticism", one each).

Explicit caller filters remain authoritative over anything inferred. If planning fails or exceeds 8 s, the original question drives the vector leg, FTS gets a locally derived keyword set (`fallbackFtsQuery`), the question is treated as a lookup, and the response carries `meta.reformulationDegraded`.

## Authentication and environment

Required runtime variables:

```bash
DATABASE_URL=postgresql://...
GOOGLE_CLOUD_PROJECT=your-project-id
GOOGLE_CLOUD_LOCATION=global
RAG_CORPUS_VERSION=legacy-8b8207373510d69e
RAG_RETRIEVAL_MODE=versioned    # the only mode; may be left unset
RAG_ACTIVE_INDEX_BUILD_ID=...   # the one active build for this corpus
GOOGLE_SERVICE_ACCOUNT_JSON=... # Vercel only: Vertex service-account key
```

`versioned` is the only retrieval mode (the default); `legacy` and `shadow`
were removed with migration 0015, and setting either fails closed. Ask serves
the build named by `RAG_ACTIVE_INDEX_BUILD_ID` or, without it, the
`rag_serving_pointer` row; with neither it refuses to serve. Table existence
never changes behavior.
The active build, corpus, pipeline, embedding model, and text/image input
versions are part of retrieval telemetry and readiness. A versioned
build must match every configured identity field and be in the allowed state;
readiness is rechecked after a 30-second TTL, and the build must be the one
active build for its corpus.

Local ADC setup is external to the application:

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project "$GOOGLE_CLOUD_PROJECT"
npm run google:verify-adc
```

ADC is required for the data pipeline — index builds (`npm run rag:index:build`), the OCR path, and every offline script — because project attribution and promotional-credit verification depend on it. The Vercel runtime has no ADC and authenticates to the same Vertex project with `GOOGLE_SERVICE_ACCOUNT_JSON`. Every path bills the Cloud project, so Ask and OCR stop together if the project's billing is disabled.

## Retrieval index

### Why the old representation was replaced

The legacy index stored one vector for an entire article and mixed the primary image into that same vector. This caused three major problems:

1. facts late in long articles were diluted or omitted;
2. text and visual intent competed inside one vector;
3. a changed input could silently retain a stale vector.

The RAG-v2 index, active since 2026-08-03, stores text and visual evidence separately.

### `article_chunks`

Article bodies are normalized and split deterministically at sentence boundaries. Defaults:

- target size: 3,200 characters;
- sentence overlap: up to 600 characters;
- stable ID: `{index_build_id}:{article_id}:{4-digit chunk_index}` (legacy NULL-build rows drop the build prefix);
- input version: `article-chunk-v1`.

Every record stores the chunk text, FTS vector, 768-dimensional embedding, model, input version, and SHA-256 canonical input hash. The hash includes the model, version, and exact embedding input.

The query ranks evidence within each article, retains a bounded set of the best
passages, deduplicates articles, and only then applies the final article limit.
Reranking and answer generation receive the exact passages that earned the
rank instead of blindly taking the first part of `body_plain`.

### `article_images`

Each article image has its own record and vector:

- stable ID: `{index_build_id}:{article_id}:image:{3-digit image_index}` (legacy rows drop the build prefix);
- image URL and caption;
- model and input version (`article-image-v1`);
- canonical input hash including the image bytes.

Visual queries search this index. The closest matched image is promoted to the first image position returned to the UI and model. Index builds read image bytes from R2; an object that can't be fetched fails that image only and never blocks text retrieval.

### Legacy vectors (removed)

Migration 0015 dropped the Gemini-era 768-dimension `embedding` columns on `articles`, `article_chunks` and `article_images`, their HNSW indexes, and the unused `answer_cache` table, together with the `legacy` and `shadow` retrieval modes that read them. Retrieval never switches on table existence: `article_chunks` and `article_images` are served only for an explicit build.

## Hybrid search

The canonical retrieval service starts PostgreSQL FTS immediately and runs
query embedding/vector search as an independent branch. It returns hybrid when
both succeed, FTS-only when embedding or vector retrieval fails, vector-only
when FTS fails, and a typed error only when neither signal succeeds. Every
period and facet search, text or visual, uses this service; the pipeline passes
one shared query embedding to all of them. Fusion is Reciprocal Rank Fusion
with k = 40. FTS ranks with `ts_rank_cd` (cover density, normalized by
length). Date ranges of 90 days or more use month-stratified vector
selection. Vector weights are:

- text: `0.6` vector / `0.4` FTS;
- visual: `0.7` vector / `0.3` FTS.

Vector queries set `hnsw.ef_search = 100` and `hnsw.iterative_scan = 'relaxed_order'` for filtered ANN recall. Versioned FTS searches article, chunk, and `article_images.caption` evidence. Article-level matches are emitted once, and the exact matched caption/image is promoted for downstream use.

Retrieval results are not cached. A timeout or abort never launches duplicate work under the same expired deadline.

## Periods, ranking and evidence

`src/lib/evidence.ts` decides what the writer reads.

**A class year.** An `overview` naming a class reads the front pages of its years, as any short span does, plus up to eight of the class's own stories (`fetchClassStories`): any naming the class (from the spring before it arrives, when its acceptances are reported), and headlines on its arrival in the fall of its first year and its commencement in the spring of its last. Headlines, not text: "freshman" and "graduates" in article text matched sports and staff news. A request for photographs reads the same issues, only articles with photographs, 15 in all; with none, the ranked search runs instead. The writer is told the question means the class's years and to tell them in order from arrival to graduation, since its usual rule (say first what the archive lacks) made it open with "no article about the class as a group". Readers' own questions in production on 2026-12-11 were mostly class years.

**Periods.** A comparison keeps the periods it names. A `broad`, `count` or `overview` question over more than three years is split into decades (clipped to the stated range); with no years, every decade from 1950 to 2006, or for an implied span, that span plus the ten years before it. A lookup is one search over the whole range or the filter; a year the question states also covers the four months after it, since an early-January issue often reports the year before and replies follow into spring (caller filters stay exact).

**Searches.** Each period runs the main query and each facet through the canonical hybrid service, all sharing one query embedding, with a per-search limit that keeps the pool near its target (40 candidates for a lookup, 120 broad, 60 photos; at most 12 searches). The speculative search of the reader's own words joins the pool. A `count` question also gets exact per-year counts of articles containing its keywords (`countMentionsByYear`); photo words ("photograph", "pictures") are left out of the counted keywords (`countedWords`), since photographs are counted from the articles' images. A lookup with fewer than 5 keyword hits adds trigram word-similarity matches (`searchArticlesFuzzy`, `pg_trgm`, threshold 0.55), so a misspelled name still finds its article; it returns nothing until migration 0017 has run.

**Ranking.** The whole pool is scored once by Voyage `rerank-3`, reading each article whole when it fits in 6,000 characters and its matched passages otherwise (8 s budget). Articles at 0.30 or above (0.25 for photos) pass; these thresholds are provisional, to be set from the logged score spreads. If Voyage fails, the Claude judge scores a round-robin shortlist of 40 across periods (keep 4+ text, 3+ visual) and the evidence is flagged `rankingDegraded`. A period holding at least 10 issues with nothing passing gets one wider search (at most two such retries).

**Selection.** Each period gets its share of the target (12 for a lookup, 24 broad, 15 photos), the remainder filled by score; evidence is in date order except for lookups, which stay in score order. When nothing passes, the closest candidates are kept as `nearest` for the no-evidence reply. An "evidence selected" log line lists every candidate id and score per period.

**Holdings.** For every period the writer is told how many issues and articles the archive holds (and the dates, when there are six or fewer), so a thin answer for a thin decade reads as such.

**Topic timeline.** Every question except lookups also runs `topicTimeline` (`src/lib/db.ts`) beside retrieval: for the plan's keywords over the whole archive, per decade, how many articles match, the first and last, and how many carry photographs with their first and last dates. A sample of 25 articles cannot say when something first or last appeared; this can. The writer gets only the first and last dates, never the decade counts, which without surviving issues invite raw comparisons.

**Article facts.** After ranking, each chosen article picks up its row in `article_facts` (`src/lib/article-facts.ts`, 1.5 s budget, skipped on a stale body hash): its kind (letter, editorial, column, news, review) with where that came from, a letter's salutation, dates in its text with what each one dates, the quotations it carries with speaker and the author's stance toward each, and key figures. Rules fill the certain kinds from `edition.json` for free (`npm run rag:facts -- --rules`: a salutation alone on the first line makes a letter, a "columnist" byline title a column); a one-time Batch pass with Haiku 5.5 extracts the rest (`npm run rag:facts -- --extract --dry-run`, then `--yes`), keeping only spans found verbatim in the text. A model's kind below 0.8 confidence is never shown.

## Writing the answer

`src/lib/answer-writer.ts` sends each article as a `search_result` content block with citations enabled. Its title, which the writer reads but cannot cite, carries what it must not guess: the kind of piece when known (`[Letter to the editor] …`), "issue of" the edition date with its weekday, any signed date or month-and-day in the text that falls in another year (`signed Dec. 31 (December 31, 1966)`), who it quotes, and quotations its author repeats to rebut. Its citable blocks are a details line (headline, "Issue of" date, page, section, byline, a column's byline title), a letter's salutation when the body lacks it, the text in sentence-aligned blocks of about 320 characters, and its image captions. The text carries dates in brackets where it counts from the issue (`withDateNotes`): each day it names ("Saturday's [Sept. 28, 1985] meeting", "last week [Jan. 21–25, 1985]", its weekdays; a past weekday is the last before the issue, one the sentence puts ahead ("will meet Tuesday") the next after it), "last term", "last spring" or "last month" where the issue settles it ("late last term [fall 1968]" in a January issue), and the year of a month and day in another year ("Dec. 31 [1966]"). Named days and habits ("Good Friday", "every Monday", "Monday through Friday") get none. The writer reads the date where it reads the fact; in titles alone it ignored them. Last comes an **Archive records** search result (source `archive-records`) holding what is computed from the whole archive: a missing requested issue; holdings per period, which a search lists only for thin periods (no issues, or few enough to name) so the writer isn't tempted into coverage caveats; keyword counts, by year for a span of up to 12 years and otherwise by decade, each with surviving issues and a rate per issue, plus decades ranked by count, the peak year and the decade with the highest rate worked out; and the topic timeline's first and last dates and photographs. After them comes a brief: conversation so far, the issue read for an edition question, the year digest when there is one, the question as a JSON string, and the length (no more than 350 words for broad questions, so answers land under 400, 150 for a lookup, 300 for an issue; about 200 for photos). Article text sent is capped at 4,000 characters for a search result, 3,000 for a front-page story, 6,000 for an issue's page-one articles and a summary for the rest.

The Citations API cannot be combined with structured output, so the answer is plain streamed text. Within a text block, citations can arrive before or after its words; markers (`[1972-03-15-4, 1973-01-10-2]`, and `[archive]` for the Archive records) are therefore added when each block ends, in the order the passages were cited. `[archive]` shows once a sentence, like an article's chip (`archiveMarkerTracker`, shared by the stream and the final text); once a line hid it from true count sentences, which graders then counted as uncited. In the final text a block that holds more than one sentence also carries its marker after each sentence inside it, since its citation covers them all. In the final text a block's marker waits when a later block of the same sentence cites the same articles, so a sentence carries each source once.

**Answer check.** Once the text has streamed, `src/lib/answer-review.ts` reads it sentence by sentence; the reader is already reading, and the final text replaces the streamed one when it is done.

- Two repairs in code come first and stand whether or not the model check runs.
  - **Issue month.** A sentence that opens on the cited issue's own month or year ("In March 1975, the board voted") is rewritten to the period the date notes in the article's full text give ("In late February 1975"; a broad answer's excerpt can leave the note out), and flagged `issue_month_corrected`. Only notes in sentences that share a name with it count (two names for a printed other-year date like "Nov. 15 [1969]"), or three words; notes in sentences about telling the Transcript don't; and all of them must agree. Sentences about the piece, what someone said, or a plan as it stood ("was to") keep the issue date. Over the 601 such sentences in the saved eval runs it fired 19 times, none clearly wrong.
  - **Citations code can name.** An uncited line about an embedded photograph that shares two words with that photo's caption cites its article; an uncited line naming one article's writer (a plain-name byline) before what they wrote cites that article; when the writer has two pieces in the evidence, the one whose issue date the line gives, else the one the answer cites elsewhere.
- Code checks, logged and returned in `meta.answerReview.flags`, change nothing: a figure, quotation or year not in the articles a sentence cites; the issue year given to something the text dates to the year before; the issue's month given to an event the cited passage dates relative to the issue ("last week", "Saturday"); a piece called a letter, editorial, column or review when its trusted kind is another; a quotation the author rebuts, or one whose speaker the sentence doesn't name; an archive-wide claim without `[archive]`.
- One Haiku 5.5 call (8 s, low effort, no thinking) then sees each sentence alone with a few passages. An uncited sentence that names a date, figure, person or place is given a citation when a passage among the three articles sharing its rarest words (and the Archive records, for a line about counts or spans) states it. The citation needs at least five words quoted verbatim from the passage, goes only to passages holding them, and every figure in the line must be printed there. A line about what is absent, or one summing up coverage, the archive or a decade ("The 1985 coverage centered on…", "In the 2000s…"), is never cited to an article: in the 2026-12-12 eval the check's wrong citations were all such lines. Uncited lines nothing states, and cited lines (flagged by a code check, or quoting speech) that their own article contradicts, are only flagged (`check_not_supported`, `check_contradicted`): in the 2026-12-12 eval, marks on such lines were wrong 14 times in 16 and corrections 3 in 6, while added citations were right 26 in 27. A failed or slow check leaves the answer as written.

Hiding uncited sentences instead (tried 2026-12-11) cut true summaries and the key line of "not in the archive" answers. Grounding (`groundAgentAnswer`) then:

1. drops markers for ids the writer was not given;
2. builds citations from the markers left, in order;
3. removes Markdown links and bare URLs;
4. allows an inline image only when it belongs to a cited article, replaces its alt text with the stored caption, and caps output at three images.

Sources listed with the answer are the cited articles, then the owners of images the answer embeds. The client numbers chips by first citation.

**Confidence.** Low when nothing scored the evidence, the answer was cut off, or nothing was cited; medium with fewer than three citations, or when a multi-period answer cites only one period; high otherwise.

**No evidence.** When no article passes, or the writer cites nothing, the reply is deterministic: it names periods the archive has no issues from, lists the few issues a sparse period has, or says how many issues were searched, and points to the closest articles. It never turns retrieval silence into a claim that something did not happen.

**Failures.** A refusal, abort, or timeout (30 s) becomes an `error` outcome that is reported, never stored; a spent quota fails the request with 429. Follow-up suggestions (Haiku, 8 s) fail to an empty list; the answer check fails to the answer as written.

## Prepared answers

`npm run rag:prepare` (`scripts/rag/build-prepared-answers.ts`) writes answers for the landing page's suggested questions (`src/features/ask-archive/data/question-pool.ts`). Each question is planned and searched exactly as a live one (`gatherEvidenceForQuestion`), written by Claude Opus 5.5 at high effort through the Message Batches API using the same request the live writer sends, then checked by a second Opus batch that reads the answer against its articles and brief and lists any unsupported claim, misquotation, or overreach. Answers that pass, with follow-ups, are upserted into `prepared_answers` keyed by normalized question and the served `index_build_id`; Ask ignores rows from other builds. Run state is written under `evaluation/prepared-answers/<run>/` and `--resume` continues a run. The batch spend (about $3–5 for every question) is printed, not added to the daily budget counter. Run it after each index build switch.

At request time, `findPreparedAnswer` (1 s budget, null on any failure) is tried for a first-turn question with no filters that is not a regenerate and not an evaluation run. A hit streams back in short word runs with `meta.preparedAnswer`.

## Deadlines and cancellation

| Stage                 |                     Local budget |
| --------------------- | -------------------------------: |
| Prepared-answer read  |                              1 s |
| Planning              |                              8 s |
| Query embedding       |                             10 s |
| Hybrid/DB retrieval   |   8 s default, 10 s route budget |
| Ranking (Voyage)      |    8 s; judge fallback 12 s      |
| Answer writing        |                             30 s |
| Follow-up suggestions |                              8 s |
| History/budget reads  |                         2 s each |
| Turn persistence      |                            1.5 s |
| Entire request        | 55 s (Vercel `maxDuration` 60 s) |

Neon HTTP queries receive `fetchOptions.signal`. The database wrapper also races the operation against the abort event. This dual mechanism cancels the real fetch and still guarantees the caller returns if a driver or test double ignores `AbortSignal`.

`DbTimeoutError`, `QuotaExhaustedError`, stage wrappers, and the global deadline remain distinct so JSON and SSE errors identify the failing stage.

## Caching and conversations

There is no answer cache. Since `243f9d0` every question runs the full pipeline: the semantic tier matched paraphrases at 0.94 similarity and could serve one reader another's answer. The only stored answers are the prepared answers above, matched on the normalized question text and the served build, never on similarity.

Query embeddings have a five-minute bounded LRU. Retrieval results themselves are not cached, so `meta.method` and the retrieval log always describe the current request's own signals.

Conversation turns live in Neon for `ASK_SESSION_TTL_DAYS` (default 7, clamped to
[1, 30]) — the same window the browser-side sidebar keeps a thread for, so a
reopened thread never loses its follow-up context. Each successful write
transaction:

1. inserts the turn, cited IDs, and bounded citation snapshots when the expand-only column is available;
2. deletes expired global rows;
3. keeps only the newest five rows for that session (the prompt-context budget, separate from the recall window).

Each snapshot pins a content revision, headline/date metadata, a bounded evidence
excerpt, and registered image metadata. Session hydration uses the snapshot
instead of rereading a later mutable article row; legacy turns without snapshots
retain the old lookup fallback. The route bounds persistence latency so a slow
history write cannot indefinitely delay a response.

## Cost accounting

Rates represented by `src/lib/cost-tracker.ts` (per million tokens):

| Model                                         |  Input |          Output |
| --------------------------------------------- | -----: | --------------: |
| `claude-haiku-5-5`                            |  $0.10 |           $0.50 |
| `claude-sonnet-5-5`                           |  $2.00 |          $10.00 |
| `claude-opus-5-5` (prepared answers, batch at half price) | $4.00 | $20.00 |
| `voyage-context-4`, `voyage-multimodal-3.5`   |  $0.12 |             N/A |
| `rerank-3`                                    |  $0.05 |             N/A |

A live broad question costs about 7–10 cents, a lookup 3–4 cents, and a prepared answer nothing.

The daily guard is `RAG_DAILY_BUDGET_USD` (default `$2`, clamped to `$50`), kept per environment in `ai_spend_by_scope` by UTC day and `VERCEL_ENV` scope (`local` outside Vercel); the refusal's countdown runs to UTC midnight. While Neon is unreadable, requests continue until estimated blind spend reaches `$0.50`. Isolated live
evaluation uses a separate ledger with a hard `$10` aggregate stop limit. These
counters are application safety controls, not Google Cloud billing
reconciliation; promotional-credit usage must be verified in Cloud Billing.

## Migrations and index builds

No migration runs automatically at application startup. `npm run db:migrate` applies the ledger-tracked schema migrations; seeding and backfills maintain schema data and the legacy NULL-build rows only. Served indexes are built with `npm run rag:index:build`, never `db:embed`:

```bash
npm run rag:index:build -- --dry-run --yes                       # read-only plan and cost
npm run rag:index:build -- --create --corpus <corpus-id> --yes   # prints <build-id>
npm run rag:index:build -- --populate <build-id> --yes           # deterministic records, no model calls
npm run rag:index:build -- --embed-text <build-id> --yes
npm run rag:index:build -- --embed-images <build-id> --yes       # bytes fetched from R2
npm run rag:index:build -- --finalize <build-id> --yes           # 'validated' or 'failed'
npm run rag:index:build -- --activate <build-id> --yes
```

Then set `RAG_ACTIVE_INDEX_BUILD_ID` and `RAG_CORPUS_VERSION` together, redeploy, and run `npm run rag:health`. `--activate` refuses while the same corpus already has an active build; roll the old one back with `--rollback-activation` first, or build under a new corpus id.

Build behavior:

- text inputs batch up to 50 records;
- image inputs run one at a time;
- one transient retry is allowed;
- quota exhaustion stops the run cleanly;
- rerunning resumes rows whose vector is missing, keyed by exact input hash;
- there is no `--force`: a changed model, input, or version means a new build.

Seed still writes NULL-build chunk and image rows; nothing embeds or serves them.

Do not run migrations, backfills, or index builds against production merely to execute unit or read-only golden tests.

## Verification

Local deterministic checks:

```bash
npm run typecheck
npm run lint
npm run test:run
npm run build
npm run rag:health     # read-only serving-filter check
npm run rag:smoke      # live: posts every landing prompt at /api/ask (about 1¢ per question)
```

Answer quality and speed are measured with `npm run rag:answer-eval -- --yes --label <run>` against a running server: the 24 questions in `tests/api/rag-answer-eval-questions.json` (ten across the question types: broad, count, a missing issue, year overview, a misspelled lookup, a follow-up, a false premise, photos; ten targeted questions that each set a date, type, holder or scope trap, with the truth read from the database; and four class years, three in readers' own words), recorded to `evaluation/answers/<label>/` with the full text of every cited article, the Archive records and what the answer check changed, and graded by hand against `scripts/rag/answer-eval-rubric.md` (sentence by sentence since version 2: citation recall, unsupported claims, citation precision, and the four targeted error counts). It costs about $1.50–2 per run.

Live golden questions are opt-in:

```bash
RUN_RAG_GOLDEN=1 npx vitest run tests/api/rag-golden-questions.test.ts
```

The live suite requires `DATABASE_URL`, `GOOGLE_CLOUD_PROJECT`, and working ADC. It never rewrites the baseline. Historical citation counts and self-reported confidence are informational; frozen source/fact assertions and security invariants determine correctness.

After activating a new index build, verify:

1. `npm run rag:health` passes and the build has no pending text chunks;
2. missing image count is understood;
3. normal, visual, negative, broad multi-decade, and prompt-injection questions;
4. `npm run rag:prepare -- --yes` has stored prepared answers for the new build;
5. citations resolve to returned article IDs;
6. Vertex AI and Neon telemetry show the intended project, model, and query count;
7. billing export or Cloud Billing shows the intended promotional-credit attribution.

## Known limitations

- The route still has separate JSON and SSE orchestration, so contract tests must cover both.
- The query-embedding LRU is per Vercel instance, not globally coherent.
- An image whose R2 object can't be fetched has no image vector; it remains searchable through text and captions.
- The golden catalog is intentionally small and must continue gaining independently verified source IDs and facts; citation quantity is not an accuracy metric.
- Promotional-credit consumption cannot be proven from model response metadata alone; Cloud Billing is authoritative.
