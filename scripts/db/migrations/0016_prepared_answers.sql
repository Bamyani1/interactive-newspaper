-- Answers to the landing page's suggested questions, written offline by
-- scripts/rag/build-prepared-answers.ts and served instantly when a reader
-- asks one of them word for word with no filters and no earlier turns.
-- Rows are tied to the index build their evidence came from: after a switch
-- to a new build, Ask stops serving them until the script runs again.

CREATE TABLE IF NOT EXISTS prepared_answers (
  question_key text NOT NULL,
  index_build_id text NOT NULL,
  question text NOT NULL,
  answer text NOT NULL,
  citations jsonb NOT NULL,
  source_articles jsonb NOT NULL,
  follow_ups jsonb NOT NULL DEFAULT '[]'::jsonb,
  confidence text NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
  mode text NOT NULL CHECK (mode IN ('text', 'visual')),
  model text NOT NULL,
  claim_check jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (question_key, index_build_id)
);
