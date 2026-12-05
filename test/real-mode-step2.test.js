import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';

import { app as realServerApp } from '../src/server.js';
import {
  createRegenRouter,
  signWebhookPayload,
} from '../src/services/webhook.js';

/**
 * Test-only in-memory query harness matching the Supabase PostgREST chain
 * used by webhook.js (`regen_approval_queue`, `regen_outbox`, `audit_log`).
 * Lives strictly inside the test suite — production src/ uses real Supabase only.
 */
function createTestSupabaseHarness() {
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
      order(col, { ascending = true } = {}) {
        orderSpec = { col, ascending };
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
        if (!rows[0]) {
          return { data: null, error: { message: 'No row returned' } };
        }
        return { data: rows[0], error: null };
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };

    async function execute() {
      const store = tables[tableName];
      if (!store) {
        return { data: null, error: { message: `Unknown table ${tableName}` } };
      }

      if (op === 'insert') {
        const now = new Date().toISOString();
        const row = {
          id: crypto.randomUUID(),
          created_at: now,
          updated_at: now,
          ...insertPayload,
        };
        if (tableName === 'regen_approval_queue') {
          const dup = store.find((r) => r.canonical_hash === row.canonical_hash);
          if (dup) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
          }
        }
        if (tableName === 'regen_outbox') {
          const dup = store.find((r) => r.event_id === row.event_id);
          if (dup) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
          }
        }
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

describe('Real Mode Step 2 — src/server.js mounted routes & security guards', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.API_KEY = process.env.API_KEY;
    savedEnv.REGEN_WEBHOOK_SECRET = process.env.REGEN_WEBHOOK_SECRET;
    savedEnv.SUPABASE_URL = process.env.SUPABASE_URL;
    savedEnv.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
    process.env.API_KEY = 'step2-real-api-key-001';
    process.env.REGEN_WEBHOOK_SECRET = 'step2-regen-secret-001';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
  });

  afterEach(() => {
    for (const k of ['API_KEY', 'REGEN_WEBHOOK_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  test('server.js enforces verifyWebhookMiddleware, apiKeyMiddleware, Approve Mode policy, and fails closed without real Supabase', async () => {
    const srv = await startHttpServer(realServerApp);
    try {
      // 1. POST /api/regen/webhook without signature -> 401
      const noSigRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Platform Engineer', company: 'Stripe' }),
      });
      assert.equal(noSigRes.status, 401);

      // 2. POST /api/regen/webhook with invalid signature -> 401
      const badSigRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-regen-signature': 'sha256=' + 'f'.repeat(64),
        },
        body: JSON.stringify({ title: 'Platform Engineer', company: 'Stripe' }),
      });
      assert.equal(badSigRes.status, 401);

      // 3. POST /api/regen/webhook with valid signature but forbidden autoApply -> 400
      const forbiddenBody = JSON.stringify({
        title: 'Platform Engineer',
        company: 'Stripe',
        autoApply: true,
      });
      const forbiddenRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-regen-signature': signWebhookPayload(forbiddenBody),
        },
        body: forbiddenBody,
      });
      assert.equal(forbiddenRes.status, 400);

      // 4. POST /api/regen/webhook with valid signature + valid payload, no real Supabase -> 503 (no fake data)
      const validBody = JSON.stringify({
        title: 'Platform Engineer',
        company: 'Stripe',
        url: 'https://stripe.com/jobs/123',
      });
      const noDbRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-regen-signature': signWebhookPayload(validBody),
        },
        body: validBody,
      });
      assert.equal(noDbRes.status, 503);

      // 5. GET /api/regen/pending without x-api-key (even with x-bypass-auth) -> 401
      const pendingUnauth = await fetch(`${srv.baseUrl}/api/regen/pending`, {
        headers: { 'x-bypass-auth': 'true' },
      });
      assert.equal(pendingUnauth.status, 401);

      // 6. GET /api/regen/pending with valid x-api-key, no real Supabase -> 503
      const pendingNoDb = await fetch(`${srv.baseUrl}/api/regen/pending`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(pendingNoDb.status, 503);

      // 7. POST /api/regen/approve/:id without x-api-key -> 401
      const approveUnauth = await fetch(
        `${srv.baseUrl}/api/regen/approve/${crypto.randomUUID()}`,
        { method: 'POST' }
      );
      assert.equal(approveUnauth.status, 401);

      // 8. POST /api/regen/approve/:id with invalid UUID -> 400
      const approveBadId = await fetch(`${srv.baseUrl}/api/regen/approve/not-a-uuid`, {
        method: 'POST',
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(approveBadId.status, 400);
    } finally {
      await srv.close();
    }
  });
});

describe('Real Mode Step 2 — Full HTTP Webhook -> Pending -> Human Approve -> Lock Flow', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.API_KEY = process.env.API_KEY;
    savedEnv.REGEN_WEBHOOK_SECRET = process.env.REGEN_WEBHOOK_SECRET;
    process.env.API_KEY = 'step2-flow-api-key-999';
    process.env.REGEN_WEBHOOK_SECRET = 'step2-flow-webhook-secret-999';
  });

  afterEach(() => {
    if (savedEnv.API_KEY === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = savedEnv.API_KEY;
    if (savedEnv.REGEN_WEBHOOK_SECRET === undefined) delete process.env.REGEN_WEBHOOK_SECRET;
    else process.env.REGEN_WEBHOOK_SECRET = savedEnv.REGEN_WEBHOOK_SECRET;
  });

  test('webhook creates pending_approval draft, lists in pending, approves & locks once, and rejects re-approval', async () => {
    const testDb = createTestSupabaseHarness();
    const testApp = express();
    testApp.use(
      express.json({
        verify: (req, _res, buf) => {
          req.rawBody = buf;
        },
      })
    );
    testApp.use(createRegenRouter({ supabase: testDb }));

    const srv = await startHttpServer(testApp);
    try {
      // 1. Ingest signed Regen webhook -> creates draft with status pending_approval
      const webhookPayload = JSON.stringify({
        event: 'draft.pending_approval',
        data: {
          title: 'Senior Backend Engineer',
          company: 'Vercel',
          url: 'https://vercel.com/careers/backend-eng',
          location: 'Remote',
          description: 'Build distributed build & edge systems.',
        },
      });

      const ingestRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-regen-signature': signWebhookPayload(webhookPayload),
        },
        body: webhookPayload,
      });
      assert.equal(ingestRes.status, 201);
      const ingestJson = await ingestRes.json();
      assert.equal(ingestJson.success, true);
      assert.equal(ingestJson.created, true);
      assert.equal(ingestJson.status, 'pending_approval');
      assert.equal(ingestJson.approveMode, true);
      assert.equal(ingestJson.draft.status, 'pending_approval');
      assert.equal(ingestJson.draft.locked, false);

      const draftId = ingestJson.draft.id;

      // 2. Duplicate webhook deduplicates without creating another draft
      const dupRes = await fetch(`${srv.baseUrl}/api/regen/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-regen-signature': signWebhookPayload(webhookPayload),
        },
        body: webhookPayload,
      });
      assert.equal(dupRes.status, 200);
      const dupJson = await dupRes.json();
      assert.equal(dupJson.created, false);
      assert.equal(dupJson.draft.id, draftId);
      assert.equal(testDb.tables.regen_approval_queue.length, 1);

      // 3. GET /api/regen/pending returns the pending_approval draft
      const pendingRes = await fetch(`${srv.baseUrl}/api/regen/pending`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(pendingRes.status, 200);
      const pendingJson = await pendingRes.json();
      assert.equal(pendingJson.success, true);
      assert.equal(pendingJson.drafts.length, 1);
      assert.equal(pendingJson.drafts[0].id, draftId);
      assert.equal(pendingJson.drafts[0].status, 'pending_approval');

      // 4. Reject approval request containing forbidden auto-apply or CAPTCHA bypass flags
      const unsafeApprove = await fetch(`${srv.baseUrl}/api/regen/approve/${draftId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ approvedBy: 'shahid', bypassCaptcha: true }),
      });
      assert.equal(unsafeApprove.status, 400);

      // 5. Human approve moves pending_approval -> approved and locks draft
      const approveRes = await fetch(`${srv.baseUrl}/api/regen/approve/${draftId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ approvedBy: 'shahid', notes: 'Reviewed and approved manually.' }),
      });
      assert.equal(approveRes.status, 200);
      const approveJson = await approveRes.json();
      assert.equal(approveJson.success, true);
      assert.equal(approveJson.status, 'approved');
      assert.equal(approveJson.locked, true);
      assert.equal(approveJson.draft.status, 'approved');
      assert.equal(approveJson.draft.locked, true);
      assert.equal(approveJson.draft.approved_by, 'shahid');
      assert.ok(approveJson.draft.locked_at);
      assert.equal(approveJson.outboxEvent.event_type, 'draft.approved');
      assert.equal(approveJson.outboxEvent.status, 'pending');

      // 6. Second approve attempt on locked draft -> 409 Conflict
      const reApproveRes = await fetch(`${srv.baseUrl}/api/regen/approve/${draftId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.API_KEY,
        },
        body: JSON.stringify({ approvedBy: 'shahid' }),
      });
      assert.equal(reApproveRes.status, 409);

      // 7. Pending queue is now empty
      const afterPendingRes = await fetch(`${srv.baseUrl}/api/regen/pending`, {
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(afterPendingRes.status, 200);
      const afterPendingJson = await afterPendingRes.json();
      assert.equal(afterPendingJson.drafts.length, 0);

      // 8. Unknown draft ID -> 404
      const missingRes = await fetch(`${srv.baseUrl}/api/regen/approve/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: { 'x-api-key': process.env.API_KEY },
      });
      assert.equal(missingRes.status, 404);

      // 9. Audit log recorded ingestion, dedupe, and human approval+lock
      const actions = testDb.tables.audit_log.map((a) => a.action);
      assert.deepEqual(actions, [
        'draft_created_pending_approval',
        'draft_deduplicated',
        'draft_approved_and_locked',
      ]);
    } finally {
      await srv.close();
    }
  });
});
