import cron from 'node-cron';
import {
  APPROVE_MODE,
  assertApproveModeSafe,
  getRealSupabaseClient,
  sendToRegen,
} from '../services/webhook.js';
import { logger } from '../utils/logger.js';

export const MAX_OUTBOX_ATTEMPTS = 5;

/**
 * Exponential backoff in milliseconds (`baseDelayMs * 2^(attempts - 1)`),
 * capped at `maxDelayMs`.
 */
export function computeBackoffMs(attempts, baseDelayMs = 1000, maxDelayMs = 300000) {
  const step = Math.max(0, (Number(attempts) || 1) - 1);
  return Math.min(baseDelayMs * Math.pow(2, step), maxDelayMs);
}

async function writeOutboxAudit(supabase, { action, entityId, metadata }) {
  const { error } = await supabase.from('audit_log').insert({
    actor: 'regen_outbox_worker',
    action,
    entity_type: 'regen_outbox',
    entity_id: entityId || null,
    metadata: {
      ...metadata,
      approve_mode: APPROVE_MODE.enabled,
      auto_apply: APPROVE_MODE.autoApply,
      auto_send_email: APPROVE_MODE.autoSendEmail,
      bypass_captcha: APPROVE_MODE.bypassCaptcha,
      bypass_otp: APPROVE_MODE.bypassOtp,
    },
  });

  if (error) {
    throw new Error(`Failed to write outbox audit_log: ${error.message}`);
  }
}

/**
 * Processes a single `regen_outbox` row with Approve Mode enforcement,
 * exponential backoff retries, and dead-lettering after `maxAttempts` (default 5).
 */
export async function processOutboxEvent(row, options = {}) {
  const supabase = options.supabase || getRealSupabaseClient();
  const sendFn = options.sendFn || sendToRegen;
  const maxAttempts = Number.isInteger(options.maxAttempts) && options.maxAttempts > 0
    ? options.maxAttempts
    : MAX_OUTBOX_ATTEMPTS;
  const baseDelayMs = Number.isFinite(options.baseDelayMs) ? options.baseDelayMs : 1000;
  const maxDelayMs = Number.isFinite(options.maxDelayMs) ? options.maxDelayMs : 300000;
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextAttempts = (row.attempts || 0) + 1;

  // Enforce Approve Mode safety before any outbound dispatch.
  try {
    assertApproveModeSafe(row.payload, {
      allowApprovedStatus: row.event_type === 'draft.approved' && row.payload?.locked === true,
    });
  } catch (policyErr) {
    const { data: deadRow, error: deadErr } = await supabase
      .from('regen_outbox')
      .update({
        status: 'dead_letter',
        attempts: nextAttempts,
        dead_lettered_at: nowIso,
        last_error: policyErr.message,
      })
      .eq('id', row.id)
      .select('*')
      .single();

    if (deadErr) {
      throw new Error(`Failed to dead-letter unsafe outbox event ${row.id}: ${deadErr.message}`);
    }

    await writeOutboxAudit(supabase, {
      action: 'outbox_event_dead_lettered_policy',
      entityId: row.id,
      metadata: { event_id: row.event_id, attempts: nextAttempts, error: policyErr.message },
    });

    return { outcome: 'dead_letter', row: deadRow, error: policyErr.message };
  }

  try {
    const dispatchPayload =
      row.payload && typeof row.payload === 'object' ? { ...row.payload } : {};

    await sendFn(row.event_type, dispatchPayload, {
      url: options.url,
      secret: options.secret,
      timeoutMs: options.timeoutMs,
      supabase,
      requireDb: false,
    });

    const { data: sentRow, error: sentErr } = await supabase
      .from('regen_outbox')
      .update({
        status: 'sent',
        attempts: nextAttempts,
        sent_at: nowIso,
        last_error: null,
      })
      .eq('id', row.id)
      .select('*')
      .single();

    if (sentErr) {
      throw new Error(`Failed to mark outbox event ${row.id} sent: ${sentErr.message}`);
    }

    await writeOutboxAudit(supabase, {
      action: 'outbox_event_sent',
      entityId: row.id,
      metadata: { event_id: row.event_id, event_type: row.event_type, attempts: nextAttempts },
    });

    return { outcome: 'sent', row: sentRow };
  } catch (err) {
    const errorMessage = (err?.message || String(err)).slice(0, 1000);

    if (nextAttempts >= maxAttempts) {
      const { data: deadRow, error: deadErr } = await supabase
        .from('regen_outbox')
        .update({
          status: 'dead_letter',
          attempts: nextAttempts,
          dead_lettered_at: nowIso,
          last_error: errorMessage,
        })
        .eq('id', row.id)
        .select('*')
        .single();

      if (deadErr) {
        throw new Error(`Failed to dead-letter outbox event ${row.id}: ${deadErr.message}`);
      }

      await writeOutboxAudit(supabase, {
        action: 'outbox_event_dead_lettered',
        entityId: row.id,
        metadata: { event_id: row.event_id, attempts: nextAttempts, error: errorMessage },
      });

      logger.error('[Regen Outbox] Event moved to dead_letter after max attempts', {
        id: row.id,
        eventId: row.event_id,
        attempts: nextAttempts,
        error: errorMessage,
      });

      return { outcome: 'dead_letter', row: deadRow, error: errorMessage };
    }

    const backoffMs = computeBackoffMs(nextAttempts, baseDelayMs, maxDelayMs);
    const nextAttemptAt = new Date(nowMs + backoffMs).toISOString();

    const { data: failedRow, error: failErr } = await supabase
      .from('regen_outbox')
      .update({
        status: 'failed',
        attempts: nextAttempts,
        next_attempt_at: nextAttemptAt,
        last_error: errorMessage,
      })
      .eq('id', row.id)
      .select('*')
      .single();

    if (failErr) {
      throw new Error(`Failed to update retry state for outbox event ${row.id}: ${failErr.message}`);
    }

    await writeOutboxAudit(supabase, {
      action: 'outbox_event_retry_scheduled',
      entityId: row.id,
      metadata: {
        event_id: row.event_id,
        attempts: nextAttempts,
        backoff_ms: backoffMs,
        next_attempt_at: nextAttemptAt,
        error: errorMessage,
      },
    });

    logger.warn('[Regen Outbox] Delivery failed; scheduled exponential backoff retry', {
      id: row.id,
      eventId: row.event_id,
      attempts: nextAttempts,
      nextAttemptAt,
      error: errorMessage,
    });

    return { outcome: 'failed', row: failedRow, nextAttemptAt, backoffMs, error: errorMessage };
  }
}

/**
 * Fetches due `pending` and retryable `failed` events from real Supabase Postgres
 * `regen_outbox` and processes them with exponential backoff and dead-lettering.
 */
export async function processRegenOutboxBatch(options = {}) {
  const supabase = options.supabase || getRealSupabaseClient();
  const maxAttempts = Number.isInteger(options.maxAttempts) && options.maxAttempts > 0
    ? options.maxAttempts
    : MAX_OUTBOX_ATTEMPTS;
  const limit = Math.min(Math.max(parseInt(options.limit, 10) || 20, 1), 100);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const { data: dueEvents, error } = await supabase
    .from('regen_outbox')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lte('next_attempt_at', nowIso)
    .lt('attempts', maxAttempts)
    .order('next_attempt_at', { ascending: true })
    .limit(limit);

  if (error) {
    throw new Error(`Supabase query failed for regen_outbox batch: ${error.message}`);
  }

  const summary = {
    processed: 0,
    sent: 0,
    failed: 0,
    deadLettered: 0,
    results: [],
  };

  for (const row of dueEvents || []) {
    const result = await processOutboxEvent(row, { ...options, supabase, maxAttempts, nowMs });
    summary.processed += 1;
    if (result.outcome === 'sent') summary.sent += 1;
    else if (result.outcome === 'dead_letter') summary.deadLettered += 1;
    else summary.failed += 1;
    summary.results.push(result);
  }

  return summary;
}

/**
 * Schedules the recurring 1-minute durable regen_outbox worker.
 */
export function scheduleRegenOutboxWorker() {
  cron.schedule('*/1 * * * *', async () => {
    try {
      const result = await processRegenOutboxBatch();
      if (result.processed > 0) {
        logger.info('[Regen Outbox] Batch complete', {
          processed: result.processed,
          sent: result.sent,
          failed: result.failed,
          deadLettered: result.deadLettered,
        });
      }
    } catch (err) {
      logger.error('[Regen Outbox] Worker batch failed:', { error: err.message });
    }
  }, {
    scheduled: true,
    timezone: 'Asia/Kolkata',
  });
  logger.info('Scheduled job: Regen Outbox Worker (Every 1 min)');
}
