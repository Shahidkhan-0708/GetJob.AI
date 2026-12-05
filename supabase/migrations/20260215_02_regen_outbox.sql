-- ============================================================
-- Real Mode Step 2 & 3: Regen Outbox & Approval Queue Migration
-- Target: Supabase Postgres (run in Supabase SQL Editor)
-- Safety: Approve Mode ON — drafts start as `pending_approval`
--         and can only move to `approved` + `locked = true`
--         or `rejected` + `locked = true` via explicit human action.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Regen Outbox (durable outbound webhook delivery queue)
CREATE TABLE IF NOT EXISTS regen_outbox (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         TEXT NOT NULL UNIQUE,
  event_type       TEXT NOT NULL,
  payload          JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'sent', 'failed', 'dead_letter')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error       TEXT,
  sent_at          TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regen_outbox_status_next_attempt
  ON regen_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_regen_outbox_created_at
  ON regen_outbox (created_at DESC);

-- 2. Regen Approval Queue (human-in-the-loop draft gating)
CREATE TABLE IF NOT EXISTS regen_approval_queue (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_hash  TEXT NOT NULL UNIQUE,
  source_event_id TEXT,
  event_type      TEXT NOT NULL DEFAULT 'draft.pending_approval',
  title           TEXT NOT NULL,
  company         TEXT NOT NULL,
  url             TEXT,
  location        TEXT,
  description     TEXT,
  match_score     NUMERIC(5,2),
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'pending_approval'
                    CHECK (status IN ('pending_approval', 'approved', 'rejected')),
  locked          BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at       TIMESTAMPTZ,
  approved_by     TEXT,
  approved_at     TIMESTAMPTZ,
  rejected_by     TEXT,
  rejected_at     TIMESTAMPTZ,
  rejected_reason TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regen_approval_queue_status_created
  ON regen_approval_queue (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_regen_approval_queue_locked
  ON regen_approval_queue (locked);

-- 3. Audit Log (idempotent creation if not already applied)
CREATE TABLE IF NOT EXISTS audit_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   UUID,
  metadata    JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_entity
  ON audit_log (entity_type, entity_id);

-- 4. Automatic updated_at triggers
CREATE OR REPLACE FUNCTION set_regen_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_regen_outbox_updated_at ON regen_outbox;
CREATE TRIGGER trg_regen_outbox_updated_at
  BEFORE UPDATE ON regen_outbox
  FOR EACH ROW EXECUTE FUNCTION set_regen_updated_at();

DROP TRIGGER IF EXISTS trg_regen_approval_queue_updated_at ON regen_approval_queue;
CREATE TRIGGER trg_regen_approval_queue_updated_at
  BEFORE UPDATE ON regen_approval_queue
  FOR EACH ROW EXECUTE FUNCTION set_regen_updated_at();

-- 5. Lock down direct anon/client access (service-role API only)
ALTER TABLE regen_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE regen_approval_queue ENABLE ROW LEVEL SECURITY;
