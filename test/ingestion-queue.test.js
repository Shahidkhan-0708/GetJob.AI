import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJobHash, normalizeJobUrl } from '../src/utils/job-hash.js';
import { backoffMs, fetchWithRetry } from '../src/utils/retry.js';
import { processNextIngestionJob, nextRetryDelayMs } from '../src/services/ingestion-queue.service.js';

describe('canonicalJobHash', () => {
  test('same posting via tracking links hashes identically', () => {
    const a = canonicalJobHash({ url: 'https://boards.greenhouse.io/stripe/jobs/123?utm_source=linkedin&gh_src=x' });
    const b = canonicalJobHash({ url: 'https://boards.greenhouse.io/stripe/jobs/123/' });
    assert.equal(a, b);
    assert.match(a, /^[0-9a-f]{64}$/);
  });

  test('different postings hash differently', () => {
    const a = canonicalJobHash({ url: 'https://example.com/jobs/1' });
    const b = canonicalJobHash({ url: 'https://example.com/jobs/2' });
    assert.notEqual(a, b);
  });

  test('falls back to title|company|location without URL', () => {
    const a = canonicalJobHash({ title: 'Backend Engineer', company: 'Acme', location: 'Remote' });
    const b = canonicalJobHash({ title: ' backend   engineer ', company: 'ACME', location: 'remote' });
    assert.equal(a, b);
  });

  test('normalizeJobUrl sorts params and drops fragments', () => {
    assert.equal(
      normalizeJobUrl('https://EXAMPLE.com/jobs?b=2&a=1#apply'),
      'https://example.com/jobs?a=1&b=2',
    );
  });
});

describe('retry/backoff', () => {
  test('backoff grows exponentially and caps', () => {
    const noJitter = () => 0;
    assert.equal(backoffMs(1, { baseMs: 1000, random: noJitter }), 1000);
    assert.equal(backoffMs(2, { baseMs: 1000, random: noJitter }), 2000);
    assert.equal(backoffMs(3, { baseMs: 1000, random: noJitter }), 4000);
    assert.equal(backoffMs(30, { baseMs: 1000, maxMs: 60000, random: noJitter }), 60000);
  });

  test('queue retry delay starts at 30s and caps at 1h (+jitter)', () => {
    assert.ok(nextRetryDelayMs(1) >= 30000);
    assert.ok(nextRetryDelayMs(20) <= 3600000 * 1.25);
  });

  test('fetchWithRetry retries 5xx then succeeds', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return { status: calls < 3 ? 503 : 200, ok: calls >= 3 };
    };
    const res = await fetchWithRetry('https://example.com/jobs', {}, {
      retries: 3, baseMs: 1, fetchImpl, sleepImpl: async () => {},
    });
    assert.equal(res.status, 200);
    assert.equal(calls, 3);
  });

  test('fetchWithRetry does not retry 404', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { status: 404, ok: false }; };
    const res = await fetchWithRetry('https://example.com/jobs', {}, {
      retries: 3, baseMs: 1, fetchImpl, sleepImpl: async () => {},
    });
    assert.equal(res.status, 404);
    assert.equal(calls, 1);
  });
});

function fakeSupabase(claimedJob) {
  const updates = [];
  return {
    updates,
    rpc: async () => ({ data: claimedJob ? [claimedJob] : [], error: null }),
    from: () => ({
      update: (patch) => ({
        eq: async () => { updates.push(patch); return { error: null }; },
      }),
    }),
  };
}

describe('ingestion queue state machine', () => {
  const baseJob = {
    id: 'job-1', user_id: 'user-1', source_type: 'greenhouse',
    source_token: 'stripe', company: 'Stripe', role_query: 'Backend',
    location_query: '', attempts: 1, max_attempts: 5,
  };

  test('empty queue returns null', async () => {
    const outcome = await processNextIngestionJob({ supabase: fakeSupabase(null) });
    assert.equal(outcome, null);
  });

  test('success marks completed with result', async () => {
    const supabase = fakeSupabase(baseJob);
    const outcome = await processNextIngestionJob({
      supabase,
      handler: async () => ({ found: 3, saved: 2, duplicatesSkipped: 1 }),
    });
    assert.equal(outcome.status, 'completed');
    assert.equal(supabase.updates[0].status, 'completed');
    assert.equal(supabase.updates[0].result.saved, 2);
  });

  test('failure marks failed with future next_retry_at', async () => {
    const supabase = fakeSupabase(baseJob);
    const now = new Date('2026-12-22T00:00:00Z');
    const outcome = await processNextIngestionJob({
      supabase,
      now: () => now,
      handler: async () => { throw new Error('board down'); },
    });
    assert.equal(outcome.status, 'failed');
    assert.equal(supabase.updates[0].status, 'failed');
    assert.ok(new Date(supabase.updates[0].next_retry_at) > now);
    assert.match(supabase.updates[0].last_error, /board down/);
  });

  test('exhausted attempts go to dead_letter', async () => {
    const supabase = fakeSupabase({ ...baseJob, attempts: 5, max_attempts: 5 });
    const outcome = await processNextIngestionJob({
      supabase,
      handler: async () => { throw new Error('still down'); },
    });
    assert.equal(outcome.status, 'dead_letter');
    assert.equal(supabase.updates[0].status, 'dead_letter');
  });
});
