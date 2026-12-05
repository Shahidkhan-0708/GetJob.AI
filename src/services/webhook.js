import crypto from 'crypto';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { apiKeyMiddleware } from '../middleware/apiKey.js';

/**
 * Immutable Approve Mode policy for Real Mode.
 * Webhooks may only create drafts in `pending_approval` status.
 */
export const APPROVE_MODE = Object.freeze({
  enabled: true,
  draftStatus: 'pending_approval',
  approvedStatus: 'approved',
  autoApply: false,
  autoSendEmail: false,
  bypassCaptcha: false,
  bypassOtp: false,
});

const FORBIDDEN_TRUTHY_FLAGS = [
  'autoApply',
  'auto_apply',
  'autoSend',
  'auto_send',
  'autoSendEmail',
  'auto_send_email',
  'bypassCaptcha',
  'bypass_captcha',
  'solveCaptcha',
  'solve_captcha',
  'bypassOtp',
  'bypass_otp',
  'autoOtp',
  'auto_otp',
];

const FORBIDDEN_ACTION_PATTERN = /auto[_-]?apply|auto[_-]?send|send[_-]?email|bypass[_-]?captcha|solve[_-]?captcha|bypass[_-]?otp/i;

const PLACEHOLDER_SECRETS = new Set([
  'your_regen_webhook_secret',
  'webhook_secret_key',
  'your_webhook_secret',
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const supabaseClients = new Map();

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

function resolveRegenSecret(overrideSecret) {
  const secret = firstNonEmpty(overrideSecret, process.env.REGEN_WEBHOOK_SECRET);
  if (!secret || PLACEHOLDER_SECRETS.has(secret)) {
    return '';
  }
  return secret;
}

function resolveRegenUrl(overrideUrl) {
  return firstNonEmpty(overrideUrl, process.env.REGEN_WEBHOOK_URL);
}

function hasRealSupabaseConfig() {
  const url = firstNonEmpty(process.env.SUPABASE_URL, config.supabase.url);
  const serviceKey = firstNonEmpty(process.env.SUPABASE_SERVICE_KEY, config.supabase.serviceKey);
  if (!url || !serviceKey) return false;
  if (url.includes('mock') || serviceKey.includes('mock')) return false;
  if (url.includes('your-project.supabase.co')) return false;
  if (serviceKey.includes('your-supabase-service-role-key')) return false;
  return true;
}

/**
 * Returns a real Supabase Postgres client (service role).
 * Throws immediately (HTTP 503) if real Supabase credentials are missing or mocked.
 */
export function getRealSupabaseClient() {
  const url = firstNonEmpty(process.env.SUPABASE_URL, config.supabase.url);
  const serviceKey = firstNonEmpty(process.env.SUPABASE_SERVICE_KEY, config.supabase.serviceKey);

  if (!hasRealSupabaseConfig()) {
    throw createHttpError(
      'Real Supabase Postgres configuration is required (SUPABASE_URL and SUPABASE_SERVICE_KEY). Mock/demo mode is disabled.',
      503
    );
  }

  const cacheKey = `${url}::${crypto.createHash('sha256').update(serviceKey).digest('hex').slice(0, 12)}`;
  if (!supabaseClients.has(cacheKey)) {
    supabaseClients.set(
      cacheKey,
      createClient(url, serviceKey, { auth: { persistSession: false } })
    );
  }
  return supabaseClients.get(cacheKey);
}

/**
 * Enforces Approve Mode ON and safety policies across payloads.
 * Rejects any directive to auto-apply, auto-send email, or bypass CAPTCHA/OTP.
 */
export function assertApproveModeSafe(payload, { allowApprovedStatus = false } = {}) {
  if (!payload || typeof payload !== 'object') return;

  const visited = new Set();
  const stack = [payload];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    if (current.approveMode === false || current.approve_mode === false) {
      throw createHttpError('Approve Mode violation: Approve Mode must remain ON.', 400);
    }

    for (const flag of FORBIDDEN_TRUTHY_FLAGS) {
      if (current[flag] === true || current[flag] === 'true' || current[flag] === 1) {
        throw createHttpError(
          `Safety policy violation: "${flag}" is strictly forbidden in Real Mode (Approve Mode ON).`,
          400
        );
      }
    }

    for (const key of ['action', 'command', 'mode', 'event', 'type']) {
      if (typeof current[key] === 'string' && FORBIDDEN_ACTION_PATTERN.test(current[key])) {
        throw createHttpError(
          `Safety policy violation: action "${current[key]}" is forbidden when Approve Mode is ON.`,
          400
        );
      }
    }

    if (typeof current.status === 'string' && current.status.trim() !== '') {
      const allowed = allowApprovedStatus
        ? [APPROVE_MODE.draftStatus, APPROVE_MODE.approvedStatus]
        : [APPROVE_MODE.draftStatus];
      if (!allowed.includes(current.status)) {
        throw createHttpError(
          `Approve Mode violation: webhook drafts may only use status "${APPROVE_MODE.draftStatus}", received "${current.status}".`,
          400
        );
      }
    }

    for (const value of Object.values(current)) {
      if (value && typeof value === 'object') {
        stack.push(value);
      }
    }
  }
}

function serializePayload(payload) {
  if (Buffer.isBuffer(payload)) return payload;
  if (typeof payload === 'string') return Buffer.from(payload, 'utf8');
  return Buffer.from(JSON.stringify(payload ?? {}), 'utf8');
}

/**
 * Generates an HMAC-SHA256 signature (`sha256=<hex>`) using REGEN_WEBHOOK_SECRET.
 */
export function signWebhookPayload(payload, overrideSecret) {
  const secret = resolveRegenSecret(overrideSecret);
  if (!secret) {
    throw createHttpError('REGEN_WEBHOOK_SECRET is required to sign Regen webhook payloads.', 503);
  }
  const digest = crypto
    .createHmac('sha256', secret)
    .update(serializePayload(payload))
    .digest('hex');
  return `sha256=${digest}`;
}

/**
 * Verifies an incoming Regen webhook signature using REGEN_WEBHOOK_SECRET
 * and constant-time comparison (`crypto.timingSafeEqual`).
 *
 * Supports both:
 * - `verifyWebhook(req)` where `req` is an Express request
 * - `verifyWebhook(payload, signature, options)`
 */
export function verifyWebhook(payloadOrReq, signatureHeader, options = {}) {
  let payload = payloadOrReq;
  let signature = signatureHeader;
  let opts = options;

  if (
    payloadOrReq &&
    typeof payloadOrReq === 'object' &&
    !Buffer.isBuffer(payloadOrReq) &&
    'headers' in payloadOrReq &&
    (signatureHeader === undefined || typeof signatureHeader === 'object')
  ) {
    opts = typeof signatureHeader === 'object' && signatureHeader !== null ? signatureHeader : {};
    const headers = payloadOrReq.headers || {};
    signature =
      headers['x-regen-signature'] ||
      headers['x-webhook-signature'] ||
      headers['x-signature-256'] ||
      '';
    payload = payloadOrReq.rawBody !== undefined ? payloadOrReq.rawBody : payloadOrReq.body;
  }

  const secret = resolveRegenSecret(opts.secret);
  if (!secret || typeof signature !== 'string' || signature.trim() === '') {
    return false;
  }

  const normalized = signature.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]+$/i.test(normalized) || normalized.length % 2 !== 0) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(serializePayload(payload))
    .digest('hex');

  const providedBuf = Buffer.from(normalized, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Express middleware verifying incoming Regen webhooks via `verifyWebhook(req)`.
 */
export function verifyWebhookMiddleware(req, res, next) {
  if (!verifyWebhook(req)) {
    logger.warn('Rejected Regen webhook with missing or invalid signature', { ip: req.ip });
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing or invalid Regen webhook signature.',
    });
  }
  return next();
}

function buildCanonicalHash({ company, title, url, externalJobId }) {
  const parts = [
    String(company || '').trim().toLowerCase(),
    String(title || '').trim().toLowerCase(),
    String(url || externalJobId || '').trim().toLowerCase(),
  ];
  return crypto.createHash('sha256').update(parts.join('|'), 'utf8').digest('hex');
}

async function recordAuditEvent(supabase, { actor, action, entityType, entityId = null, metadata = {} }) {
  const { error } = await supabase.from('audit_log').insert({
    actor,
    action,
    entity_type: entityType,
    entity_id: entityId,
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
    throw createHttpError(`Failed to write Supabase audit_log: ${error.message}`, 500);
  }
}

async function enqueueOutboxEvent(supabase, { eventId, eventType, payload, status = 'pending' }) {
  const { data, error } = await supabase
    .from('regen_outbox')
    .insert({
      event_id: eventId,
      event_type: eventType,
      payload: {
        ...payload,
        approve_mode: APPROVE_MODE.enabled,
        auto_apply: APPROVE_MODE.autoApply,
        auto_send_email: APPROVE_MODE.autoSendEmail,
        bypass_captcha: APPROVE_MODE.bypassCaptcha,
        bypass_otp: APPROVE_MODE.bypassOtp,
      },
      status,
      attempts: status === 'sent' ? 1 : 0,
      sent_at: status === 'sent' ? new Date().toISOString() : null,
      next_attempt_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (error) {
    throw createHttpError(`Failed to write Supabase regen_outbox: ${error.message}`, 500);
  }
  return data;
}

function parseOptionalMatchScore(data) {
  const raw = data?.match_score ?? data?.matchScore;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return null;
  }
  return Number(num.toFixed(2));
}

/**
 * Creates a real draft row in Supabase Postgres `regen_approval_queue` with
 * `status: 'pending_approval'` and `locked: false`. Rejects any fake/demo fallback or auto-action.
 */
export async function createWebhookDraft(payload, options = {}) {
  assertApproveModeSafe(payload);

  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  const company = typeof data?.company === 'string' ? data.company.trim() : '';
  const url = typeof data?.url === 'string' ? data.url.trim() : '';
  const externalJobId = typeof data?.externalJobId === 'string' ? data.externalJobId.trim() : '';

  if (!title || !company) {
    throw createHttpError('Webhook draft payload requires real non-empty "title" and "company" fields.', 400);
  }

  const supabase = options.supabase || getRealSupabaseClient();
  const canonicalHash =
    typeof data?.canonicalHash === 'string' && data.canonicalHash.trim()
      ? data.canonicalHash.trim()
      : buildCanonicalHash({ company, title, url, externalJobId });

  const { data: existing, error: lookupErr } = await supabase
    .from('regen_approval_queue')
    .select('*')
    .eq('canonical_hash', canonicalHash)
    .maybeSingle();

  if (lookupErr) {
    throw createHttpError(`Supabase lookup failed for regen_approval_queue: ${lookupErr.message}`, 500);
  }

  if (existing) {
    await recordAuditEvent(supabase, {
      actor: 'regen_webhook',
      action: 'draft_deduplicated',
      entityType: 'regen_approval_queue',
      entityId: existing.id,
      metadata: {
        canonical_hash: canonicalHash,
        existing_status: existing.status,
        locked: Boolean(existing.locked),
      },
    });

    return {
      created: false,
      draft: existing,
      status: existing.status,
      approveMode: APPROVE_MODE.enabled,
    };
  }

  const eventType = firstNonEmpty(payload?.event, payload?.type, 'draft.pending_approval');
  const sourceEventId = firstNonEmpty(payload?.id, data?.eventId) || null;
  const matchScore = parseOptionalMatchScore(data);

  const insertRow = {
    canonical_hash: canonicalHash,
    source_event_id: sourceEventId,
    event_type: eventType,
    title,
    company,
    url: url || null,
    location: typeof data?.location === 'string' ? data.location.trim() || null : null,
    description: typeof data?.description === 'string' ? data.description : null,
    match_score: matchScore,
    payload: data,
    status: APPROVE_MODE.draftStatus,
    locked: false,
  };

  const { data: createdDraft, error: insertErr } = await supabase
    .from('regen_approval_queue')
    .insert(insertRow)
    .select('*')
    .single();

  if (insertErr) {
    throw createHttpError(`Supabase insert failed for regen_approval_queue: ${insertErr.message}`, 500);
  }

  await recordAuditEvent(supabase, {
    actor: 'regen_webhook',
    action: 'draft_created_pending_approval',
    entityType: 'regen_approval_queue',
    entityId: createdDraft.id,
    metadata: {
      canonical_hash: canonicalHash,
      status: APPROVE_MODE.draftStatus,
      source_url: url || null,
    },
  });

  return {
    created: true,
    draft: createdDraft,
    status: APPROVE_MODE.draftStatus,
    approveMode: APPROVE_MODE.enabled,
  };
}

/**
 * Lists all drafts currently awaiting human approval (`status = 'pending_approval'`)
 * from real Supabase Postgres `regen_approval_queue`.
 */
export async function listPendingDrafts(options = {}) {
  const supabase = options.supabase || getRealSupabaseClient();
  const limit = Math.min(Math.max(parseInt(options.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(options.offset, 10) || 0, 0);

  const { data, error } = await supabase
    .from('regen_approval_queue')
    .select('*')
    .eq('status', APPROVE_MODE.draftStatus)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    throw createHttpError(`Supabase query failed for regen_approval_queue: ${error.message}`, 500);
  }

  return data || [];
}

/**
 * Moves a draft from `pending_approval` -> `approved` and locks it (`locked = true`)
 * after explicit human approval. Never auto-applies, never auto-sends email,
 * and never bypasses CAPTCHA/OTP.
 */
export async function approveDraft(id, options = {}) {
  if (typeof id !== 'string' || !UUID_REGEX.test(id.trim())) {
    throw createHttpError('Invalid draft ID: must be a valid UUID.', 400);
  }

  assertApproveModeSafe(options.metadata || {}, { allowApprovedStatus: false });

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
      `Draft ${draftId} cannot be approved: current status is "${existing.status}" (locked=${Boolean(existing.locked)}).`,
      409
    );
  }

  const now = new Date().toISOString();
  const approvedBy = firstNonEmpty(options.approvedBy, 'human_operator');

  const { data: approved, error: updateErr } = await supabase
    .from('regen_approval_queue')
    .update({
      status: APPROVE_MODE.approvedStatus,
      locked: true,
      locked_at: now,
      approved_at: now,
      approved_by: approvedBy,
    })
    .eq('id', draftId)
    .eq('status', APPROVE_MODE.draftStatus)
    .eq('locked', false)
    .select('*')
    .maybeSingle();

  if (updateErr) {
    throw createHttpError(`Supabase update failed for regen_approval_queue: ${updateErr.message}`, 500);
  }
  if (!approved) {
    throw createHttpError(`Draft ${draftId} was already modified or locked concurrently.`, 409);
  }

  const outboxEvent = await enqueueOutboxEvent(supabase, {
    eventId: `approve:${approved.id}`,
    eventType: 'draft.approved',
    payload: {
      draft_id: approved.id,
      title: approved.title,
      company: approved.company,
      url: approved.url,
      status: APPROVE_MODE.approvedStatus,
      locked: true,
      approved_by: approvedBy,
      approved_at: now,
      notes: typeof options.notes === 'string' ? options.notes.trim() || null : null,
    },
    status: 'pending',
  });

  await recordAuditEvent(supabase, {
    actor: approvedBy,
    action: 'draft_approved_and_locked',
    entityType: 'regen_approval_queue',
    entityId: approved.id,
    metadata: {
      previous_status: APPROVE_MODE.draftStatus,
      new_status: APPROVE_MODE.approvedStatus,
      locked: true,
      outbox_event_id: outboxEvent.event_id,
    },
  });

  return {
    draft: approved,
    outboxEvent,
    status: APPROVE_MODE.approvedStatus,
    locked: true,
    approveMode: APPROVE_MODE.enabled,
  };
}

/**
 * Verifies an incoming Express webhook request from Regen and creates a
 * `pending_approval` draft in real Supabase Postgres.
 */
export async function handleIncomingWebhook(req, options = {}) {
  if (!verifyWebhook(req, undefined, options)) {
    throw createHttpError('Invalid or missing Regen webhook signature.', 401);
  }

  return createWebhookDraft(req.body, options);
}

/**
 * Creates Express route handlers for Regen webhook ingestion and human approval.
 * Accepts optional `{ supabase }` for test injection; defaults to real Supabase Postgres.
 */
export function createRegenHandlers(options = {}) {
  return {
    async ingestWebhook(req, res) {
      try {
        const result = await createWebhookDraft(req.body, { supabase: options.supabase });
        res.status(result.created ? 201 : 200).json({
          success: true,
          ...result,
        });
      } catch (err) {
        const statusCode = err.statusCode || 500;
        logger.error('Regen webhook ingestion failed', { statusCode, error: err.message });
        res.status(statusCode).json({ success: false, error: err.message });
      }
    },

    async listPending(req, res) {
      try {
        const drafts = await listPendingDrafts({
          limit: req.query.limit,
          offset: req.query.offset,
          supabase: options.supabase,
        });
        res.json({
          success: true,
          approveMode: APPROVE_MODE.enabled,
          status: APPROVE_MODE.draftStatus,
          drafts,
        });
      } catch (err) {
        const statusCode = err.statusCode || 500;
        logger.error('Failed to list pending Regen drafts', { statusCode, error: err.message });
        res.status(statusCode).json({ success: false, error: err.message });
      }
    },

    async approveDraft(req, res) {
      try {
        const result = await approveDraft(req.params.id, {
          approvedBy: req.body?.approvedBy,
          notes: req.body?.notes,
          metadata: req.body,
          supabase: options.supabase,
        });
        res.json({
          success: true,
          ...result,
        });
      } catch (err) {
        const statusCode = err.statusCode || 500;
        logger.error('Failed to approve Regen draft', {
          id: req.params.id,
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
 * - POST /api/regen/webhook      (verifyWebhookMiddleware -> pending_approval draft)
 * - GET  /api/regen/pending      (apiKeyMiddleware -> list pending_approval drafts)
 * - POST /api/regen/approve/:id  (apiKeyMiddleware -> human approve + lock draft)
 */
export function createRegenRouter(options = {}) {
  const router = express.Router();
  const keyGuard = options.apiKeyMiddleware || apiKeyMiddleware;
  const sigGuard = options.verifyWebhookMiddleware || verifyWebhookMiddleware;
  const handlers = createRegenHandlers(options);

  router.post('/api/regen/webhook', sigGuard, handlers.ingestWebhook);
  router.get('/api/regen/pending', keyGuard, handlers.listPending);
  router.post('/api/regen/approve/:id', keyGuard, handlers.approveDraft);

  return router;
}

/**
 * Sends a signed webhook event to Regen using `REGEN_WEBHOOK_SECRET`.
 * Enforces Approve Mode ON (`pending_approval`, no auto-apply, no auto-send email,
 * no CAPTCHA/OTP bypass) and never uses fake/demo data.
 */
export async function sendToRegen(eventTypeOrPayload, maybePayload, maybeOptions = {}) {
  let eventType;
  let payload;
  let options;

  if (typeof eventTypeOrPayload === 'string') {
    eventType = eventTypeOrPayload.trim();
    payload = maybePayload && typeof maybePayload === 'object' ? { ...maybePayload } : {};
    options = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};
  } else if (eventTypeOrPayload && typeof eventTypeOrPayload === 'object') {
    payload = { ...eventTypeOrPayload };
    options = maybePayload && typeof maybePayload === 'object' ? maybePayload : {};
    eventType = firstNonEmpty(payload.event, payload.type, 'draft.pending_approval');
  } else {
    throw createHttpError('sendToRegen requires an event name or payload object.', 400);
  }

  if (!eventType) {
    throw createHttpError('sendToRegen requires a non-empty event name.', 400);
  }

  const isHumanLockedApproval =
    eventType === 'draft.approved' &&
    payload?.locked === true &&
    payload?.status === APPROVE_MODE.approvedStatus;

  assertApproveModeSafe(
    { event: eventType, ...payload },
    { allowApprovedStatus: isHumanLockedApproval }
  );

  const secret = resolveRegenSecret(options.secret);
  if (!secret) {
    throw createHttpError('REGEN_WEBHOOK_SECRET is required for sendToRegen().', 503);
  }

  const targetUrl = resolveRegenUrl(options.url);
  if (!targetUrl) {
    throw createHttpError('REGEN_WEBHOOK_URL (or options.url) is required for sendToRegen().', 503);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw createHttpError(`Invalid Regen webhook URL: "${targetUrl}".`, 400);
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw createHttpError(`Unsupported Regen webhook protocol "${parsedUrl.protocol}". Use http or https.`, 400);
  }

  if (payload.draftId && !payload.draft) {
    const supabase = options.supabase || getRealSupabaseClient();
    const { data: row, error: rowErr } = await supabase
      .from('regen_approval_queue')
      .select('*')
      .eq('id', payload.draftId)
      .maybeSingle();

    if (rowErr) {
      throw createHttpError(`Failed to fetch draft ${payload.draftId} from Supabase: ${rowErr.message}`, 500);
    }
    if (!row) {
      throw createHttpError(`Draft ${payload.draftId} not found in Supabase.`, 404);
    }
    payload.draft = row;
  }

  const timestamp = new Date().toISOString();
  const envelopeStatus = isHumanLockedApproval ? APPROVE_MODE.approvedStatus : APPROVE_MODE.draftStatus;
  const envelope = {
    id: crypto.randomUUID(),
    event: eventType,
    timestamp,
    approve_mode: APPROVE_MODE.enabled,
    status: envelopeStatus,
    policy: {
      auto_apply: APPROVE_MODE.autoApply,
      auto_send_email: APPROVE_MODE.autoSendEmail,
      bypass_captcha: APPROVE_MODE.bypassCaptcha,
      bypass_otp: APPROVE_MODE.bypassOtp,
    },
    data: payload,
  };

  const rawBody = JSON.stringify(envelope);
  const signature = signWebhookPayload(rawBody, secret);
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 10000;

  const response = await fetch(parsedUrl.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-regen-signature': signature,
      'x-regen-timestamp': timestamp,
      'x-regen-event': eventType,
    },
    body: rawBody,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const responseText = await response.text();
  if (!response.ok) {
    throw createHttpError(
      `Regen webhook delivery failed with HTTP ${response.status}: ${responseText.slice(0, 500)}`,
      502
    );
  }

  let parsedResponse = null;
  if (responseText) {
    try {
      parsedResponse = JSON.parse(responseText);
    } catch {
      parsedResponse = responseText;
    }
  }

  if (options.requireDb !== false && (options.requireDb || hasRealSupabaseConfig())) {
    const supabase = options.supabase || getRealSupabaseClient();
    await enqueueOutboxEvent(supabase, {
      eventId: envelope.id,
      eventType,
      payload: envelope,
      status: 'sent',
    });
    await recordAuditEvent(supabase, {
      actor: 'regen_webhook_outbound',
      action: 'sent_to_regen',
      entityType: 'regen_approval_queue',
      entityId: payload.draftId || payload.draft?.id || null,
      metadata: {
        event_id: envelope.id,
        event: eventType,
        target_url: parsedUrl.origin + parsedUrl.pathname,
        http_status: response.status,
        status: APPROVE_MODE.draftStatus,
      },
    });
  }

  logger.info('Sent signed event to Regen webhook', {
    eventId: envelope.id,
    event: eventType,
    status: response.status,
    approveMode: APPROVE_MODE.enabled,
  });

  return {
    delivered: true,
    status: response.status,
    eventId: envelope.id,
    signature,
    approveMode: APPROVE_MODE.enabled,
    draftStatus: APPROVE_MODE.draftStatus,
    response: parsedResponse,
  };
}
