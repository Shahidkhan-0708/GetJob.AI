# Real Mode Step 3 — Supabase Migration & Vercel Deployment Guide

## Safety & Architecture Guarantees
- **Approve Mode ON**: Incoming Regen webhooks only create drafts in `regen_approval_queue` with `status = 'pending_approval'` and `locked = false`.
- **Human-in-the-Loop Lock**: Drafts only transition to `approved` (`locked = true`) via `POST /api/regen/approve/:id` or `rejected` (`locked = true`) via `POST /api/regen/reject/:id`.
- **Never Auto-Apply / Auto-Send / Bypass**: `autoApply`, `autoSendEmail`, `bypassCaptcha`, and `bypassOtp` are strictly rejected across webhook ingestion, approval/rejection, and the outbox worker.
- **Real Supabase Postgres Only**: All Real Mode endpoints and workers fail closed (`503`) if `SUPABASE_URL` or `SUPABASE_SERVICE_KEY` are missing or mocked.
- **Durable Outbox (`regen_outbox`)**: `src/jobs/regenOutboxWorker.js` processes `pending` and retryable `failed` events with exponential backoff and moves failed events to `dead_letter` after 5 failed attempts.

---

## 1. Exact SQL to Run in Supabase Dashboard

Open **Supabase Dashboard → SQL Editor**, paste the exact contents of `supabase/migrations/20260215_02_regen_outbox.sql` below, and click **Run**:

```sql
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
```

---

## 2. Exact Vercel Environment Variables

Set the following **5 required server-side environment variables** in **Vercel Dashboard → Project Settings → Environment Variables** (`Production` and `Preview`):

| Variable | Description | Example / Format |
| --- | --- | --- |
| `SUPABASE_URL` | Your real Supabase project URL | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | Supabase service-role key (server-side only; never prefix with `VITE_`) | `eyJhbGci...` |
| `API_KEY` | Strong random key checked via `crypto.timingSafeEqual` on `x-api-key` | Generate with `openssl rand -hex 32` |
| `REGEN_WEBHOOK_SECRET` | Shared HMAC-SHA256 secret for `verifyWebhook()` and `sendToRegen()` | Generate with `openssl rand -hex 32` |
| `REGEN_WEBHOOK_URL` | HTTPS destination endpoint for outbound Regen webhooks | `https://regen.your-domain.com/webhook` |

### Security Rules for Vercel Env Vars
1. **Never** expose `SUPABASE_SERVICE_KEY`, `API_KEY`, or `REGEN_WEBHOOK_SECRET` in `VITE_*` browser variables or source code.
2. **Never** use placeholder values (`dev_admin_key_123`, `your_regen_webhook_secret`, `mock`) — `apiKeyMiddleware` and `webhook.js` explicitly reject placeholders and fail closed.
3. For the frontend Dashboard (`/dashboard`) to authenticate against `/api/regen/*` in builds without Supabase Auth or when both are active, only set `VITE_ADMIN_API_KEY` if intentionally operating a private single-operator console.

---

## 3. Mounted Endpoints & Verification Checklist

- `POST /api/regen/webhook` — Authenticated by `verifyWebhookMiddleware` (`x-regen-signature` HMAC-SHA256 with `REGEN_WEBHOOK_SECRET`). Creates `pending_approval` draft.
- `GET /api/regen/pending` — Authenticated by `apiKeyMiddleware` (`x-api-key`). Lists `pending_approval` drafts.
- `POST /api/regen/approve/:id` — Authenticated by `apiKeyMiddleware` (`x-api-key`). Moves `pending_approval` → `approved`, locks draft, enqueues `draft.approved` in `regen_outbox`.
- `POST /api/regen/reject/:id` — Authenticated by `apiKeyMiddleware` (`x-api-key`). Requires non-empty `reason`, moves `pending_approval` → `rejected`, locks draft.
- `GET /api/regen/outbox` — Authenticated by `apiKeyMiddleware` (`x-api-key`). Lists `regen_outbox` rows (optional `?status=pending|sent|failed|dead_letter`).
