import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';

import { app as realServerApp } from '../src/server.js';
import {
  MAX_OUTBOX_ATTEMPTS,
  computeBackoffMs,
  processOutboxEvent,
  processRegenOutboxBatch,
} from '../src/jobs/regenOutboxWorker.js';
import {
  createRegenStep3Router,
  listOutboxEvents,
  rejectDraft,
} from '../src/routes/regen.routes.js';
import { createRegenRouter, signWebhookPayload } from '../src/services/webhook.js';
import {
  extractMatchScore,
  formatMatchScore,
  removeDraftById,
  validateRejectReason,
} from '../f/src/lib/regen-helpers.ts';

function createStep3SupabaseHarness() {
  const tables = {
    regen_approval_queue: [],
    regen_outbox: [],
    audit_log: [],
  };

  function makeBuilder(tableName) {
    let op = 'select';
    let insertPayload = null;
    let updatePayload = null;
    const filters = [];
    let orderSpec = null;
    let limitNum = null;
    let rangeSpec = null;

    const builder = {
      select() {
        return builder;
      },
      insert(row) {
        op = 'insert';
        insertPayload = row;
        return builder;
      },
      update(patch) {
        op = 'update';
        updatePayload = patch;
        return builder;
      },
      eq(col, val) {
        filters.push((row) => row[col] === val);
        return builder;
      },
      in(col, vals) {
        filters.push((row) => vals.includes(row[col]));
        return builder;
      },
      lte(col, val) {
        filters.push((row) => row[col] <= val);
        return builder;
      },
      lt(col, val) {
        filters.push((row) => row[col] < val);
        return builder;
      },
      order(col, { ascending = true } = {}) {
        orderSpec = { col, ascending };
        return builder;
      },
      limit(n) {
        limitNum = n;
        return builder;
      },
      range(from, to) {
        rangeSpec = { from, to };
        return builder;
      },
      async maybeSingle() {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        const rows = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
        return { data: rows[0] || null, error: null };
      },
      async single() {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        const rows = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
        if (!rows[0]) return { data: null, error: { message: 'No row returned' } };
        return { data: rows[0], error: null };
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };

    async function execute() {
      const store = tables[tableName];
      if (!store) return { data: null, error: { message: `Unknown table ${tableName}` } };

      if (op === 'insert') {
        const now = new Date().toISOString();
        const row = {
          id: crypto.randomUUID(),
          created_at: now,
          updated_at: now,
          ...insertPayload,
        };
        store.push(row);
        return { data: row, error: null };
      }

      const matches = store.filter((row) => filters.every((fn) => fn(row)));

      if (op === 'update') {
        const now = new Date().toISOString();
        const updated = matches.map((row) => {
          Object.assign(row, updatePayload, { updated_at: now });
          return { ...row };
        });
        return { data: updated, error: null };
      }

      let result = matches.map((r) => ({ ...r }));
      if (orderSpec) {
        const { col, ascending } = orderSpec;
        result.sort((a, b) => {
          if (a[col] === b[col]) return 0;
          return ascending ? (a[col] < b[col] ? -1 : 1) : (a[col] > b[col] ? -1 : 1);
        });
      }
      if (rangeSpec) {
        result = result.slice(rangeSpec.from, rangeSpec.to + 1);
      }
      if (limitNum !== null) {
        result = result.slice(0, limitNum);
      }
      return { data: result, error: null };
    }

    return builder;
  }

  return {
    tables,
    from(tableName) {
      return makeBuilder(tableName);
    },
  };
}

async function startHttpServer(expressApp) {
  const server = http.createServer(expressApp);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('Real Mode Step 3 — Outbox Worker (regenOutboxWorker.js)', () => {
  test('computeBackoffMs calculates exponential backoff with max cap', () => {
    assert.equal(computeBackoffMs(1, 1000, 300000), 1000);
    assert.equal(computeBackoffMs(2, 1000, 300000), 2000);
    assert.equal(computeBackoffMs(3, 1000, 300000), 4000);
    assert.equal(computeBackoffMs(4, 1000, 300000), 8000);
    assert.equal(computeBackoffMs(10, 1000, 300000), 300000);
  });

  test('processRegenOutboxBatch sends due pending events and updates status to sent', async () => {
    const db = createStep3SupabaseHarness();
    const nowMs = Date.parse('2026-11-29T06:00:00.000Z');
    db.tables.regen_outbox.push({
      id: crypto.randomUUID(),
      event_id: 'approve:draft-1',
      event_type: 'draft.approved',
      payload: { draft_id: 'draft-1', status: 'approved', locked: true },
      status: 'pending',
      attempts: 0,
      next_attempt_at: new Date(nowMs - 1000).toISOString(),
    });

    const dispatched = [];
    const summary = await processRegenOutboxBatch({
      supabase: db,
      nowMs,
      sendFn: async (eventType, payload) => {
        dispatched.push({ eventType, payload });
        return { delivered: true, status: 200 };
      },
    });

    assert.equal(summary.processed, 1);
    assert.equal(summary.sent, 1);
    assert.equal(summary.failed, 0);
    assert.equal(summary.deadLettered, 0);
    assert.equal(dispatched.length, 1);
    assert.equal(db.tables.regen_outbox[0].status, 'sent');
    assert.equal(db.tables.regen_outbox[0].attempts, 1);
    assert.equal(db.tables.regen_outbox[0].sent_at, new Date(nowMs).toISOString());
    assert.equal(db.tables.regen_outbox[0].last_error, null);
  });

  test('retries failed deliveries with exponential backoff and dead-letters after 5 fails', async () => {
    assert.equal(MAX_OUTBOX_ATTEMPTS, 5);
    const db = createStep3SupabaseHarness();
    const rowId = crypto.randomUUID();
    const t0 = Date.parse('2026-11-29T06:00:00.000Z');

    db.tables.regen_outbox.push({
      id: rowId,
      event_id: 'evt-retry-5',
      event_type: 'draft.approved',
      payload: { draft_id: 'd1', status: 'approved', locked: true },
      status: 'pending',
      attempts: 0,
      next_attempt_at: new Date(t0).toISOString(),
    });

    const failingSend = async () => {
      throw new Error('upstream 502 bad gateway');
    };

    // Attempts 1..4 -> status 'failed' with exponential backoff
    let cursorMs = t0;
    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await processRegenOutboxBatch({
        supabase: db,
        nowMs: cursorMs,
        baseDelayMs: 1000,
        sendFn: failingSend,
      });
      assert.equal(res.processed, 1);
      assert.equal(res.failed, 1);
      assert.equal(db.tables.regen_outbox[0].status, 'failed');
      assert.equal(db.tables.regen_outbox[0].attempts, attempt);
      const expectedNext = new Date(cursorMs + 1000 * Math.pow(2, attempt - 1)).toISOString();
      assert.equal(db.tables.regen_outbox[0].next_attempt_at, expectedNext);

      // Before next_attempt_at, batch should skip it
      const earlySkip = await processRegenOutboxBatch({
        supabase: db,
        nowMs: cursorMs + 500,
        baseDelayMs: 1000,
        sendFn: failingSend,
      });
      assert.equal(earlySkip.processed, 0);

      cursorMs = Date.parse(expectedNext);
    }

    // Attempt 5 -> status 'dead_letter'
    const fifth = await processRegenOutboxBatch({
      supabase: db,
      nowMs: cursorMs,
      baseDelayMs: 1000,
      sendFn: failingSend,
    });
    assert.equal(fifth.processed, 1);
    assert.equal(fifth.deadLettered, 1);
    assert.equal(db.tables.regen_outbox[0].status, 'dead_letter');
    assert.equal(db.tables.regen_outbox[0].attempts, 5);
    assert.equal(db.tables.regen_outbox[0].dead_lettered_at, new Date(cursorMs).toISOString());

    // Dead-lettered rows are never picked up again
    const afterDead = await processRegenOutboxBatch({
      supabase: db,
      nowMs: cursorMs + 999999,
      sendFn: failingSend,
    });
    assert.equal(afterDead.processed, 0);
  });

  test('worker immediately dead-letters unsafe payload attempting autoApply or CAPTCHA bypass', async () => {
    const db = createStep3SupabaseHarness();
    const row = {
      id: crypto.randomUUID(),
      event_id: 'evt-unsafe',
      event_type: 'draft.pending_approval',
      payload: { autoApply: true, bypassCaptcha: true },
      status: 'pending',
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
    };
    db.tables.regen_outbox.push(row);

    let sendCalled = false;
    const result = await processOutboxEvent(row, {
      supabase: db,
      sendFn: async () => {
        sendCalled = true;
      },
    });

    assert.equal(sendCalled, false);
    assert.equal(result.outcome, 'dead_letter');
    assert.equal(db.tables.regen_outbox[0].status, 'dead_letter');
  });
});

describe('Real Mode Step 3 — Reject & Outbox API Routes', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.API_KEY = process.env.API_KEY;
    savedEnv.REGEN_WEBHOOK_SECRET = process.env.REGEN_WEBHOOK_SECRET;
    savedEnv.SUPABASE_URL = process.env.SUPABASE_URL;
    savedEnv.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
    process.env.API_KEY = 'step3-api-key-001';
    process.env.REGEN_WEBHOOK_SECRET = 'step3-webhook-secret-001';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
  });

  afterEach(() => {
    for (const k of ['API_KEY', 'REGEN_WEBHOOK_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  test('server.js mounts POST /api/regen/reject/:id and GET /api/regen/outbox with apiKeyMiddleware and fail-closed Supabase', async () => {
    const srv = await startHttpServer(realServerApp);
    try {
      const rejectNoKey = await fetch(`${srv.baseUrl}/api/regen/reject/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Not aligned' }),
      });
      assert.equal(rejectNoKey.status, 401);

      const rejectEmptyReason = await fetch(`${srv.baseUrl}/api/regen/reject/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ reason: '   ' }),
      });
      assert.equal(rejectEmptyReason.status, 400);

      const rejectNoDb = await fetch(`${srv.baseUrl}/api/regen/reject/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ reason: 'Wrong seniority' }),
      });
      assert.equal(rejectNoDb.status, 503);

      const outboxNoKey = await fetch(`${srv.baseUrl}/api/regen/outbox`);
      assert.equal(outboxNoKey.status, 401);

      const outboxBadStatus = await fetch(`${srv.baseUrl}/api/regen/outbox?status=bogus`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(outboxBadStatus.status, 400);

      const outboxNoDb = await fetch(`${srv.baseUrl}/api/regen/outbox`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(outboxNoDb.status, 503);
    } finally {
      await srv.close();
    }
  });

  test('reject flow locks draft with reason, blocks re-approval/re-rejection, and outbox listing returns filtered events', async () => {
    const db = createStep3SupabaseHarness();
    const testApp = express();
    testApp.use(
      express.json({
        verify: (req, _res, buf) => {
          req.rawBody = buf;
        },
      })
    );
    testApp.use(createRegenRouter({ supabase: db }));
    testApp.use(createRegenStep3Router({ supabase: db }));

    const srv = await startHttpServer(testApp);
    try {
      const payload = JSON.stringify({
        event: 'draft.pending_approval',
        data: {
          title: 'Staff Infrastructure Engineer',
          company: 'Anthropic',
          url: 'https://anthropic.com/jobs/1',
          match_score: 91.5,
        },
      });

      const ingestRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-regen-signature': signWebhookPayload(payload),
        },
        body: payload,
      });
      assert.equal(ingestRes.status, 201);
      const { draft } = await ingestRes.json();
      assert.equal(draft.match_score, 91.5);

      // Reject with reason
      const rejectRes = await fetch(`${srv.baseUrl}/api/regen/reject/${draft.id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ reason: 'Requires relocation', rejectedBy: 'shahid' }),
      });
      assert.equal(rejectRes.status, 200);
      const rejectJson = await rejectRes.json();
      assert.equal(rejectJson.status, 'rejected');
      assert.equal(rejectJson.locked, true);
      assert.equal(rejectJson.reason, 'Requires relocation');
      assert.equal(rejectJson.draft.rejected_reason, 'Requires relocation');

      // Cannot approve or re-reject a rejected & locked draft
      const approveAfterReject = await fetch(`${srv.baseUrl}/api/regen/approve/${draft.id}`, {
        method: 'POST',
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(approveAfterReject.status, 409);

      const reReject = await fetch(`${srv.baseUrl}/api/regen/reject/${draft.id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ reason: 'Another reason' }),
      });
      assert.equal(reReject.status, 409);

      // Unknown UUID -> 404
      await assert.rejects(
        () => rejectDraft(crypto.randomUUID(), { reason: 'Not found', supabase: db }),
        (err) => err.statusCode === 404
      );

      // Seed outbox rows and test GET /api/regen/outbox
      db.tables.regen_outbox.push(
        {
          id: crypto.randomUUID(),
          event_id: 'e-pending',
          event_type: 'draft.approved',
          payload: { status: 'approved' },
          status: 'pending',
          attempts: 0,
          next_attempt_at: new Date().toISOString(),
          created_at: '2026-11-29T06:00:00.000Z',
        },
        {
          id: crypto.randomUUID(),
          event_id: 'e-dead',
          event_type: 'draft.approved',
          payload: { status: 'approved' },
          status: 'dead_letter',
          attempts: 5,
          next_attempt_at: new Date().toISOString(),
          created_at: '2026-11-29T06:01:00.000Z',
        }
      );

      const allOutbox = await fetch(`${srv.baseUrl}/api/regen/outbox`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(allOutbox.status, 200);
      const allJson = await allOutbox.json();
      assert.equal(allJson.events.length, 2);

      const deadOutbox = await fetch(`${srv.baseUrl}/api/regen/outbox?status=dead_letter`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(deadOutbox.status, 200);
      const deadJson = await deadOutbox.json();
      assert.equal(deadJson.events.length, 1);
      assert.equal(deadJson.events[0].event_id, 'e-dead');

      const directList = await listOutboxEvents({ status: 'pending', supabase: db });
      assert.equal(directList.events.length, 1);
      assert.equal(directList.events[0].event_id, 'e-pending');
    } finally {
      await srv.close();
    }
  });
});

describe('Real Mode Step 3 — Frontend UI Logic (f/src/lib/regen-helpers.ts)', () => {
  test('extractMatchScore & formatMatchScore handle real scores and never fabricate fake scores', () => {
    assert.equal(extractMatchScore({ id: '1', title: 'SWE', company: 'X', status: 'pending_approval', match_score: 88.4 }), 88.4);
    assert.equal(formatMatchScore({ id: '1', title: 'SWE', company: 'X', status: 'pending_approval', match_score: 88.6 }), '89%');
    assert.equal(extractMatchScore({ id: '2', title: 'SWE', company: 'X', status: 'pending_approval', payload: { matchScore: 74 } }), 74);
    assert.equal(extractMatchScore({ id: '3', title: 'SWE', company: 'X', status: 'pending_approval', match_score: null }), null);
    assert.equal(formatMatchScore({ id: '3', title: 'SWE', company: 'X', status: 'pending_approval', match_score: null }), 'No score');
    assert.equal(extractMatchScore({ id: '4', title: 'SWE', company: 'X', status: 'pending_approval', match_score: 150 }), null);
  });

  test('validateRejectReason requires non-empty trimmed reason and removeDraftById removes target draft', () => {
    assert.equal(validateRejectReason('').valid, false);
    assert.equal(validateRejectReason('   ').valid, false);
    assert.deepEqual(validateRejectReason('  Not remote  '), { valid: true, trimmed: 'Not remote' });

    const remaining = removeDraftById([{ id: 'a' }, { id: 'b' }], 'a');
    assert.deepEqual(remaining, [{ id: 'b' }]);
  });
});
