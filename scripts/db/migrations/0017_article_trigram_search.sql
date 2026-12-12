-- Typo-tolerant keyword matching for Ask (searchArticlesFuzzy in src/lib/db.ts).
-- OCR misspells names often enough that an exact keyword can miss the one
-- article about it; trigram word similarity still finds it. Ask checks for
-- this index by name and skips fuzzy matching until it exists.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS articles_body_trgm_idx
  ON articles USING gin (body_plain gin_trgm_ops);
