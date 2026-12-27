import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/test-server.mjs';

// ---------------------------------------------------------------------------
// API-level tests — run the real Express app in-process against an
// in-memory fake Supabase (see test/helpers/). Previously these required
// a manually started backend and were skipped whenever it was down,
// which meant CI never exercised these routes at all.
// Auth: dev bypass header (NODE_ENV=development + ALLOW_DEV_AUTH_BYPASS,
// set by test/setup-env.mjs).
// ---------------------------------------------------------------------------

let server;
let BASE;

before(async () => {
  server = await startTestServer({
    seed: {
      campaigns: [{ id: 'campaign-1', name: 'Test Campaign', status: 'active' }],
      contacts: [{ id: 'contact-1', email: 'prof@example.edu', name: 'Prof Example' }],
      profiles: [{ id: 'profile-1', contact_id: 'contact-1', full_name: 'Prof Example' }],
      enrichment_results: [
        { id: 'enrich-1', profile_id: 'profile-1' },
        { id: 'enrich-2', profile_id: 'profile-1' },
      ],
      outreach: [
        {
          id: 'outreach-1', contact_id: 'contact-1', campaign_id: 'campaign-1',
          status: 'Replied', delivery_status: 'Delivered',
          reply_received_at: new Date().toISOString(),
        },
        {
          id: 'outreach-2', contact_id: 'contact-1', campaign_id: 'campaign-1',
          status: 'Ready', delivery_status: 'Pending', reply_received_at: null,
        },
      ],
    },
  });
  BASE = server.base;
});

after(async () => {
  await server.close();
});

async function api(path) {
  const res = await fetch(`${BASE}/api${path}`, {
    headers: { 'x-bypass-auth': 'true' },
  });
  if (!res.ok) throw new Error(`GET /api${path} -> ${res.status}`);
  return res.json();
}

test('backend is reachable', async () => {
  const res = await fetch(`${BASE}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
});

test('GET /api/dashboard/stats returns expected shape', async () => {
  const { success, stats } = await api('/dashboard/stats');
  assert.equal(success, true);
  assert.equal(stats.contacts, 1);
  assert.equal(stats.campaigns, 1);
  assert.ok(stats.outreach);
  assert.equal(stats.outreach.sent, 1);
  assert.equal(stats.outreach.replied, 1);
  assert.ok(stats.config);
  assert.equal(typeof stats.config.dailySendLimit, 'number');
});

test('GET /api/campaigns returns campaign list with counts', async () => {
  const { success, campaigns } = await api('/campaigns');
  assert.equal(success, true);
  assert.ok(Array.isArray(campaigns));
  assert.equal(campaigns.length, 1);
  const c = campaigns[0];
  assert.equal(c.id, 'campaign-1');
  assert.equal(c.name, 'Test Campaign');
  assert.equal(c.total, 2);
  assert.equal(c.sent, 1);
  assert.equal(c.replied, 1);
});

test('GET /api/contacts returns rows with id + email', async () => {
  const { success, contacts } = await api('/contacts?limit=3');
  assert.equal(success, true);
  assert.ok(Array.isArray(contacts));
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].id, 'contact-1');
  assert.equal(contacts[0].email, 'prof@example.edu');
  assert.equal(contacts[0].outreach.length, 2);
});

test('GET /api/profiles includes enrichmentCount', async () => {
  const { success, profiles } = await api('/profiles?limit=5');
  assert.equal(success, true);
  assert.ok(Array.isArray(profiles));
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].enrichmentCount, 2);
  assert.equal(profiles[0].contactEmail, 'prof@example.edu');
});

test('GET /api/replies returns an array', async () => {
  const { success, replies } = await api('/replies?limit=5');
  assert.equal(success, true);
  assert.ok(Array.isArray(replies));
  assert.equal(replies.length, 1);
  assert.equal(replies[0].id, 'outreach-1');
  assert.equal(replies[0].contacts.email, 'prof@example.edu');
});
