-- ============================================================
-- Idempotent job ingestion + Postgres-backed ingestion queue
-- Apply in the Supabase SQL editor before deploying the matching
-- application code. No Redis/BullMQ required: node-cron workers
-- claim rows with FOR UPDATE SKIP LOCKED.
-- ============================================================

-- 1. Dedupe key on user-scoped jobs.
-- content_hash is SHA-256 of the normalized posting URL (or
-- title|company|location when no URL exists), computed in
-- src/utils/job-hash.js. Existing rows keep NULL and are exempt
-- from the partial unique index until re-ingested.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_user_content_hash
  ON jobs (user_id, content_hash)
  WHERE content_hash IS NOT NULL;

-- 2. Ingestion queue: one row per discovery scan unit of work.
CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_type   TEXT NOT NULL,               -- greenhouse | lever | ashby
  source_token  TEXT NOT NULL,               -- board token, e.g. 'stripe'
  company       TEXT,
  role_query    TEXT NOT NULL DEFAULT '',
  location_query TEXT NOT NULL DEFAULT '',
  payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'dead_letter')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at     TIMESTAMPTZ,
  locked_by     TEXT,
  last_error    TEXT,
  result        JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_claimable
  ON ingestion_jobs (status, next_retry_at);

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_user_id
  ON ingestion_jobs (user_id);

ALTER TABLE ingestion_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own ingestion jobs" ON ingestion_jobs;
CREATE POLICY "Users can manage own ingestion jobs"
  ON ingestion_jobs FOR ALL USING (auth.uid() = user_id);

-- 3. Atomic claim: pick the oldest due job (or a stale lock older than
-- 10 minutes), mark it processing, and count the attempt. SKIP LOCKED
-- lets multiple cron workers run without double-processing.
CREATE OR REPLACE FUNCTION claim_ingestion_job(p_worker_id TEXT)
RETURNS SETOF ingestion_jobs
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  UPDATE ingestion_jobs AS j
  SET status = 'processing',
      attempts = j.attempts + 1,
      locked_at = NOW(),
      locked_by = p_worker_id,
      updated_at = NOW()
  WHERE j.id = (
    SELECT id
    FROM ingestion_jobs
    WHERE (
      status IN ('pending', 'failed') AND next_retry_at <= NOW()
    ) OR (
      status = 'processing' AND locked_at < NOW() - INTERVAL '10 minutes'
    )
    ORDER BY next_retry_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING j.*;
END;
$$;
