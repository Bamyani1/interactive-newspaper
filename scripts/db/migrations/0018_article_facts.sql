-- Facts about each article that Ask's writer and answer checks read but the
-- article text does not state plainly: what kind of piece it is, a letter's
-- salutation (the adapter strips it from the body), the dates written in the
-- text, who is quoted and how the author treats each quotation, and key
-- figures. Built by scripts/rag/build-article-facts.ts: rule facts from the
-- edition files for free, model facts through the Message Batches API.
--
-- Not tied to articles by a foreign key: a reseed deletes and reinserts
-- article rows, and paid model facts must survive that. body_hash says which
-- body text the facts were read from; Ask ignores a row whose hash no longer
-- matches the article.

CREATE TABLE IF NOT EXISTS article_facts (
  article_id text PRIMARY KEY,
  body_hash text NOT NULL,
  piece_type text CHECK (
    piece_type IN ('letter', 'editorial', 'column', 'news', 'review', 'other')
  ),
  piece_type_source text CHECK (piece_type_source IN ('rule', 'model')),
  piece_type_confidence real,
  piece_type_evidence text,
  salutation text,
  dates jsonb NOT NULL DEFAULT '[]'::jsonb,
  quotes jsonb NOT NULL DEFAULT '[]'::jsonb,
  figures jsonb NOT NULL DEFAULT '[]'::jsonb,
  model text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
