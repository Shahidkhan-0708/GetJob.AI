import express from 'express';
import { logger } from '../utils/logger.js';
import { apiKeyMiddleware } from '../middleware/apiKey.js';
import {
  APPROVE_MODE,
  assertApproveModeSafe,
  getRealSupabaseClient,
} from '../services/webhook.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_OUTBOX_STATUSES = new Set(['pending', 'sent', 'failed', 'dead_letter']);

function createHttpError(message, statusCode = 500) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function firstNonEmpty(...values) {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

/**
 * Rejects a draft in `regen_approval_queue` (`pending_approval` -> `rejected`) and
 * locks it (`locked = true`), writing an immutable `audit_log` entry.
 */
export async function rejectDraft(id, options = {}) {
  if (typeof id !== 'string' || !UUID_REGEX.test(id.trim())) {
    throw createHttpError('Invalid draft ID: must be a valid UUID.', 400);
  }

  const reason = typeof options.reason === 'string' ? options.reason.trim() : '';
  if (!reason) {
    throw createHttpError('Rejection reason is required and must be a non-empty string.', 400);
  }

  assertApproveModeSafe(options.metadata || {});

  const draftId = id.trim();
  const supabase = options.supabase || getRealSupabaseClient();

  const { data: existing, error: fetchErr } = await supabase
    .from('regen_approval_queue')
    .select('*')
    .eq('id', draftId)
    .maybeSingle();

  if (fetchErr) {
    throw createHttpError(`Supabase lookup failed for regen_approval_queue: ${fetchErr.message}`, 500);
  }
  if (!existing) {
    throw createHttpError(`Draft ${draftId} not found.`, 404);
  }
  if (existing.locked || existing.status !== APPROVE_MODE.draftStatus) {
    throw createHttpError(
      `Draft ${draftId} cannot be rejected: current status is "${existing.status}" (locked=${Boolean(existing.locked)}).`,
      409
    );
  }

  const now = new Date().toISOString();
  const rejectedBy = firstNonEmpty(options.rejectedBy, 'human_operator');

  const { data: updated, error: updateErr } = await supabase
    .from('regen_approval_queue')
    .update({
      status: 'rejected',
      locked: true,
      locked_at: now,
      rejected_at: now,
      rejected_by: rejectedBy,
      rejected_reason: reason,
    })
    .eq('id', draftId)
    .eq('status', APPROVE_MODE.draftStatus)
    .eq('locked', false)
    .select('*')
    .maybeSingle();

  if (updateErr) {
    throw createHttpError(`Supabase update failed for regen_approval_queue: ${updateErr.message}`, 500);
  }
  if (!updated) {
    throw createHttpError(`Draft ${draftId} was already modified or locked concurrently.`, 409);
  }

  const { error: auditErr } = await supabase.from('audit_log').insert({
    actor: rejectedBy,
    action: 'draft_rejected_and_locked',
    entity_type: 'regen_approval_queue',
    entity_id: draftId,
    metadata: {
      reason,
      previous_status: APPROVE_MODE.draftStatus,
      new_status: 'rejected',
      locked: true,
      approve_mode: APPROVE_MODE.enabled,
      auto_apply: APPROVE_MODE.autoApply,
      auto_send_email: APPROVE_MODE.autoSendEmail,
      bypass_captcha: APPROVE_MODE.bypassCaptcha,
      bypass_otp: APPROVE_MODE.bypassOtp,
    },
  });

  if (auditErr) {
    throw createHttpError(`Failed to write Supabase audit_log: ${auditErr.message}`, 500);
  }

  return {
    draft: updated,
    status: 'rejected',
    locked: true,
    reason,
    approveMode: APPROVE_MODE.enabled,
  };
}

/**
 * Lists outbound events from real Supabase Postgres `regen_outbox`,
 * optionally filtered by status (`pending`, `sent`, `failed`, `dead_letter`).
 */
export async function listOutboxEvents(options = {}) {
  let normalizedStatus = '';
  if (options.status !== undefined && options.status !== null) {
    if (typeof options.status !== 'string') {
      throw createHttpError(
        'Invalid outbox status filter: must be one of pending, sent, failed, dead_letter.',
        400
      );
    }
    normalizedStatus = options.status.trim();
    if (normalizedStatus && !VALID_OUTBOX_STATUSES.has(normalizedStatus)) {
      throw createHttpError(
        `Invalid outbox status "${normalizedStatus}": must be one of pending, sent, failed, dead_letter.`,
        400
      );
    }
  }

  const supabase = options.supabase || getRealSupabaseClient();
  const limit = Math.min(Math.max(parseInt(options.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(options.offset, 10) || 0, 0);

  let query = supabase
    .from('regen_outbox')
    .select('*');

  if (normalizedStatus) {
    query = query.eq('status', normalizedStatus);
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    throw createHttpError(`Supabase query failed for regen_outbox: ${error.message}`, 500);
  }

  const events = data || [];
  return {
    events,
    total: events.length,
  };
}

/**
 * Creates Express route handlers for Step 3 Regen approval rejection and outbox listing.
 * Accepts optional `{ supabase }` for test injection; defaults to real Supabase Postgres.
 */
export function createRegenStep3Handlers(options = {}) {
  return {
    async rejectDraft(req, res) {
      try {
        const result = await rejectDraft(req.params.id, {
          reason: req.body?.reason,
          rejectedBy: req.body?.rejectedBy,
          metadata: req.body,
          supabase: options.supabase,
        });
        res.json({
          success: true,
          ...result,
        });
      } catch (err) {
        const statusCode = err.statusCode || 500;
        logger.error('Failed to reject Regen draft', {
          id: req.params.id,
          statusCode,
          error: err.message,
        });
        res.status(statusCode).json({ success: false, error: err.message });
      }
    },

    async listOutbox(req, res) {
      try {
        const result = await listOutboxEvents({
          status: req.query.status,
          limit: req.query.limit,
          offset: req.query.offset,
          supabase: options.supabase,
        });
        res.json({
          success: true,
          approveMode: APPROVE_MODE.enabled,
          ...result,
        });
      } catch (err) {
        const statusCode = err.statusCode || 500;
        logger.error('Failed to list Regen outbox events', {
          statusCode,
          error: err.message,
        });
        res.status(statusCode).json({ success: false, error: err.message });
      }
    },
  };
}

/**
 * Builds an Express router mounting:
 * - POST /api/regen/reject/:id  (apiKeyMiddleware -> human reject + lock draft)
 * - GET  /api/regen/outbox      (apiKeyMiddleware -> list regen_outbox events)
 */
export function createRegenStep3Router(options = {}) {
  const router = express.Router();
  const keyGuard = options.apiKeyMiddleware || apiKeyMiddleware;
  const handlers = createRegenStep3Handlers(options);

  router.post('/api/regen/reject/:id', keyGuard, handlers.rejectDraft);
  router.get('/api/regen/outbox', keyGuard, handlers.listOutbox);

  return router;
}
