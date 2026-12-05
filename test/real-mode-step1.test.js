import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

import {
  createApiKeyMiddleware,
  requireApiKey,
  timingSafeEqualKey,
} from '../src/middleware/apiKey.js';
import {
  APPROVE_MODE,
  assertApproveModeSafe,
  createWebhookDraft,
  getRealSupabaseClient,
  handleIncomingWebhook,
  sendToRegen,
  signWebhookPayload,
  verifyWebhook,
  verifyWebhookMiddleware,
} from '../src/services/webhook.js';

function mockReqRes({ headers = {}, body = undefined, rawBody = undefined } = {}) {
  const req = {
    ip: '127.0.0.1',
    headers,
    body,
    rawBody,
  };
  const state = { statusCode: null, body: null };
  const res = {
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.body = payload;
      return this;
    },
    getStatus: () => state.statusCode,
    getBody: () => state.body,
  };
  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };
  return { req, res, next, wasNextCalled: () => nextCalled };
}

describe('Real Mode Step 1 — src/middleware/apiKey.js', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.API_KEY = process.env.API_KEY;
    savedEnv.ADMIN_API_KEY = process.env.ADMIN_API_KEY;
    delete process.env.API_KEY;
    delete process.env.ADMIN_API_KEY;
  });

  afterEach(() => {
    if (savedEnv.API_KEY === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = savedEnv.API_KEY;

    if (savedEnv.ADMIN_API_KEY === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = savedEnv.ADMIN_API_KEY;
  });

  test('timingSafeEqualKey matches identical strings and rejects mismatches/empty strings', () => {
    assert.equal(timingSafeEqualKey('secret-key-123', 'secret-key-123'), true);
    assert.equal(timingSafeEqualKey('secret-key-123', 'secret-key-124'), false);
    assert.equal(timingSafeEqualKey('short', 'much-longer-secret'), false);
    assert.equal(timingSafeEqualKey('', 'secret'), false);
    assert.equal(timingSafeEqualKey(null, 'secret'), false);
  });

  test('fails closed with 503 when no real API key is configured or placeholder is used', () => {
    const { req, res, next, wasNextCalled } = mockReqRes({
      headers: { 'x-api-key': 'dev_admin_key_123' },
    });
    requireApiKey(req, res, next);
    assert.equal(wasNextCalled(), false);
    assert.equal(res.getStatus(), 503);

    process.env.ADMIN_API_KEY = 'dev_admin_key_123';
    const second = mockReqRes({
      headers: { 'x-api-key': 'dev_admin_key_123' },
    });
    requireApiKey(second.req, second.res, second.next);
    assert.equal(second.wasNextCalled(), false);
    assert.equal(second.res.getStatus(), 503);
  });

  test('rejects missing key, wrong key, and x-bypass-auth with 401', () => {
    process.env.API_KEY = 'real-mode-prod-key-999';

    const missing = mockReqRes({ headers: { 'x-bypass-auth': 'true' } });
    requireApiKey(missing.req, missing.res, missing.next);
    assert.equal(missing.wasNextCalled(), false);
    assert.equal(missing.res.getStatus(), 401);

    const wrong = mockReqRes({ headers: { 'x-api-key': 'wrong-key' } });
    requireApiKey(wrong.req, wrong.res, wrong.next);
    assert.equal(wrong.wasNextCalled(), false);
    assert.equal(wrong.res.getStatus(), 401);
  });

  test('accepts valid x-api-key header and sets req.apiKeyAuthenticated', () => {
    process.env.API_KEY = 'real-mode-prod-key-999';

    const { req, res, next, wasNextCalled } = mockReqRes({
      headers: { 'x-api-key': 'real-mode-prod-key-999' },
    });
    requireApiKey(req, res, next);
    assert.equal(wasNextCalled(), true);
    assert.equal(res.getStatus(), null);
    assert.equal(req.apiKeyAuthenticated, true);

    const custom = createApiKeyMiddleware({ expectedKey: 'override-key-abc' });
    const overrideCall = mockReqRes({ headers: { 'x-api-key': 'override-key-abc' } });
    custom(overrideCall.req, overrideCall.res, overrideCall.next);
    assert.equal(overrideCall.wasNextCalled(), true);
  });
});

describe('Real Mode Step 1 — src/services/webhook.js', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.REGEN_WEBHOOK_SECRET = process.env.REGEN_WEBHOOK_SECRET;
    savedEnv.REGEN_WEBHOOK_URL = process.env.REGEN_WEBHOOK_URL;
    savedEnv.SUPABASE_URL = process.env.SUPABASE_URL;
    savedEnv.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
    delete process.env.REGEN_WEBHOOK_SECRET;
    delete process.env.REGEN_WEBHOOK_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
  });

  afterEach(() => {
    for (const key of ['REGEN_WEBHOOK_SECRET', 'REGEN_WEBHOOK_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  test('APPROVE_MODE constants are strictly locked ON', () => {
    assert.equal(APPROVE_MODE.enabled, true);
    assert.equal(APPROVE_MODE.draftStatus, 'pending_approval');
    assert.equal(APPROVE_MODE.autoApply, false);
    assert.equal(APPROVE_MODE.autoSendEmail, false);
    assert.equal(APPROVE_MODE.bypassCaptcha, false);
    assert.equal(APPROVE_MODE.bypassOtp, false);
  });

  test('verifyWebhook fails closed when REGEN_WEBHOOK_SECRET is missing or invalid', () => {
    const payload = { title: 'Staff Engineer', company: 'Acme' };
    assert.equal(verifyWebhook(payload, 'sha256=deadbeef'), false);

    process.env.REGEN_WEBHOOK_SECRET = 'your_regen_webhook_secret';
    assert.equal(verifyWebhook(payload, 'sha256=deadbeef'), false);
  });

  test('verifyWebhook validates HMAC-SHA256 signatures and Express requests', () => {
    process.env.REGEN_WEBHOOK_SECRET = 'regen-super-secret-2026';
    const payload = { title: 'Backend Engineer', company: 'Vercel' };
    const sig = signWebhookPayload(payload);

    assert.equal(verifyWebhook(payload, sig), true);
    assert.equal(verifyWebhook(payload, sig.replace(/^sha256=/, '')), true);
    assert.equal(verifyWebhook({ title: 'Tampered', company: 'Vercel' }, sig), false);
    assert.equal(verifyWebhook(payload, 'sha256=not-valid-hex'), false);

    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    const { req, res, next, wasNextCalled } = mockReqRes({
      headers: { 'x-regen-signature': sig },
      body: payload,
      rawBody,
    });
    assert.equal(verifyWebhook(req), true);
    verifyWebhookMiddleware(req, res, next);
    assert.equal(wasNextCalled(), true);

    const badReq = mockReqRes({
      headers: { 'x-regen-signature': 'sha256=' + '0'.repeat(64) },
      body: payload,
      rawBody,
    });
    verifyWebhookMiddleware(badReq.req, badReq.res, badReq.next);
    assert.equal(badReq.wasNextCalled(), false);
    assert.equal(badReq.res.getStatus(), 401);
  });

  test('Approve Mode guardrails reject auto-apply, auto-send email, CAPTCHA/OTP bypass, and non-draft statuses', () => {
    assert.throws(() => assertApproveModeSafe({ autoApply: true }), /autoApply/i);
    assert.throws(() => assertApproveModeSafe({ nested: { auto_send_email: true } }), /auto_send_email/i);
    assert.throws(() => assertApproveModeSafe({ bypassCaptcha: true }), /bypassCaptcha/i);
    assert.throws(() => assertApproveModeSafe({ bypass_otp: true }), /bypass_otp/i);
    assert.throws(() => assertApproveModeSafe({ approveMode: false }), /Approve Mode/i);
    assert.throws(() => assertApproveModeSafe({ status: 'applied' }), /pending_approval/i);
    assert.throws(() => assertApproveModeSafe({ action: 'auto_apply' }), /forbidden/i);

    assert.doesNotThrow(() =>
      assertApproveModeSafe({
        title: 'ML Engineer',
        company: 'Stripe',
        status: 'pending_approval',
        approveMode: true,
      })
    );
  });

  test('getRealSupabaseClient and createWebhookDraft reject mock/missing Supabase configuration', async () => {
    assert.throws(() => getRealSupabaseClient(), /Real Supabase Postgres configuration is required/);

    process.env.SUPABASE_URL = 'https://mock.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'mock-key';
    assert.throws(() => getRealSupabaseClient(), /Real Supabase Postgres configuration is required/);

    await assert.rejects(
      () => createWebhookDraft({ title: 'Systems Engineer', company: 'Cloudflare' }),
      /Real Supabase Postgres configuration is required/
    );
  });

  test('handleIncomingWebhook rejects unsigned requests with 401 before touching DB', async () => {
    process.env.REGEN_WEBHOOK_SECRET = 'regen-super-secret-2026';
    const { req } = mockReqRes({
      headers: {},
      body: { title: 'Platform Engineer', company: 'Datadog' },
    });

    await assert.rejects(() => handleIncomingWebhook(req), (err) => err.statusCode === 401);
  });

  test('sendToRegen sends real signed HTTP POST with Approve Mode ON and verifies end-to-end', async () => {
    const secret = 'regen-live-hmac-secret-xyz';
    process.env.REGEN_WEBHOOK_SECRET = secret;

    let receivedHeaders = null;
    let receivedRawBody = null;
    let verifiedOnServer = false;

    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        receivedHeaders = req.headers;
        receivedRawBody = Buffer.concat(chunks).toString('utf8');
        verifiedOnServer = verifyWebhook(receivedRawBody, req.headers['x-regen-signature'], { secret });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    process.env.REGEN_WEBHOOK_URL = `http://127.0.0.1:${port}/regen`;

    try {
      const result = await sendToRegen('draft.pending_approval', {
        title: 'Senior Backend Engineer',
        company: 'Linear',
      });

      assert.equal(result.delivered, true);
      assert.equal(result.status, 200);
      assert.equal(result.approveMode, true);
      assert.equal(result.draftStatus, 'pending_approval');
      assert.equal(verifiedOnServer, true);
      assert.equal(receivedHeaders['x-regen-event'], 'draft.pending_approval');

      const parsed = JSON.parse(receivedRawBody);
      assert.equal(parsed.approve_mode, true);
      assert.equal(parsed.status, 'pending_approval');
      assert.deepEqual(parsed.policy, {
        auto_apply: false,
        auto_send_email: false,
        bypass_captcha: false,
        bypass_otp: false,
      });

      // Verify computed signature matches standard HMAC-SHA256
      const expectedSig = 'sha256=' + crypto.createHmac('sha256', secret).update(receivedRawBody, 'utf8').digest('hex');
      assert.equal(receivedHeaders['x-regen-signature'], expectedSig);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
