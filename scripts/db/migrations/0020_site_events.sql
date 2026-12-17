-- First-party usage log: page views, time on page, clicks and key actions
-- (questions asked, searches, map tours). Written by /api/sv (browser) and by
-- the Ask and search routes (server). Kept indefinitely by the owner's choice,
-- so it stays out of the retention sweep. No IP addresses: visitor_id is a
-- random code the browser keeps, and location comes from Vercel's geo headers.

CREATE TABLE IF NOT EXISTS site_events (
  id             BIGSERIAL PRIMARY KEY,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  scope          TEXT NOT NULL CHECK (scope IN ('production', 'preview', 'development', 'local')),
  source         TEXT NOT NULL CHECK (source IN ('client', 'server')),
  type           TEXT NOT NULL,
  automated      BOOLEAN NOT NULL DEFAULT false,
  is_bot         BOOLEAN NOT NULL DEFAULT false,
  path           TEXT,
  host           TEXT,
  visitor_id     TEXT,
  session_id     TEXT,
  view_id        TEXT,
  ref            TEXT,
  referrer_host  TEXT,
  country        TEXT,
  region         TEXT,
  city           TEXT,
  device         TEXT,
  os             TEXT,
  browser        TEXT,
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_site_events_created ON site_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_events_type_created ON site_events (type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_events_visitor ON site_events (visitor_id, created_at DESC);
