-- Words the archive actually uses, for search's "Did you mean …?" when a
-- query matches nothing (suggestSearchQuery in src/lib/db.ts). A word is kept
-- once it appears in two or more articles, which leaves out most one-off OCR
-- misreadings. scripts/db/seed.mjs refreshes it after every seed; search
-- offers no suggestion until it exists.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE MATERIALIZED VIEW IF NOT EXISTS search_words AS
SELECT word, count(*)::int AS articles
  FROM (
    SELECT DISTINCT a.id, w.word
      FROM articles a,
           regexp_split_to_table(
             lower(coalesce(a.headline, '') || ' ' || coalesce(a.body_plain, '')),
             '[^a-z]+'
           ) AS w(word)
     WHERE length(w.word) BETWEEN 3 AND 24
  ) AS per_article
 GROUP BY word
HAVING count(*) >= 2;

CREATE UNIQUE INDEX IF NOT EXISTS search_words_word_idx ON search_words (word);

CREATE INDEX IF NOT EXISTS search_words_trgm_idx
  ON search_words USING gin (word gin_trgm_ops);
