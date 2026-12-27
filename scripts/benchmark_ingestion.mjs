#!/usr/bin/env node
/**
 * Ingestion queue benchmark — measures the real Postgres claim path.
 *
 * What it does (against a live Supabase project):
 *   1. Enqueues 50 ingestion_jobs for BENCHMARK_USER_ID.
 *   2. Claims them from 5 parallel workers via the claim_ingestion_job RPC
 *      (FOR UPDATE SKIP LOCKED), measuring per-claim latency (P50/P95).
 *   3. Asserts zero double-claims (every job claimed exactly once).
 *   4. Dedupe proof: upserts the same 50 jobs rows twice with
 *      content_hash + ignoreDuplicates, verifies 0 duplicates created.
 *   5. DLQ check: 3 jobs at max attempts are claimed and failed
 *      (simulated handler failure; claim + dead_letter transition are real).
 *   6. Deletes every benchmark row it created, even on failure.
 *   7. Prints one JSON object with the numbers. Nothing is estimated:
 *      if it did not run live, there are no numbers to report.
 *
 * Safety: claim_ingestion_job claims the oldest due job in the whole
 * table, so this script refuses to run while other due jobs exist.
 * Run it when the queue is quiet.
 *
 * Required env (never printed):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BENCHMARK_USER_ID
 * BENCHMARK_USER_ID must be an existing auth.users id (FK constraint).
 * Use a dedicated benchmark user, not a real person's account.
 */
import { createClient } from '@supabase/supabase-js';
import { canonicalJobHash } from '../src/utils/job-hash.js';

export const JOB_COUNT = 50;
export const WORKER_COUNT = 5;
export const DLQ_COUNT = 3;

/** Nearest-rank percentile. Returns null for an empty sample. */
export function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1];
}

export function summarizeLatencies(values) {
  const round = (n) => (n === null ? null : Math.round(n * 100) / 100);
  return {
    count: values.length,
    p50_ms: round(percentile(values, 50)),
    p95_ms: round(percentile(values, 95)),
    max_ms: values.length ? round(Math.max(...values)) : null,
  };
}

/** Ids claimed more than once — must always be empty. */
export function findDoubleClaims(claimedIds) {
  const seen = new Set();
  const doubles = new Set();
  for (const id of claimedIds) {
    if (seen.has(id)) doubles.add(id);
    seen.add(id);
  }
  return [...doubles];
}

/** Deterministic benchmark job rows; same input -> same content_hash. */
export function benchmarkJobRows(userId, runId, count = JOB_COUNT) {
  return Array.from({ length: count }, (_, i) => {
    const url = `https://benchmark.invalid/jobs/${runId}/${i}`;
    return {
      user_id: userId,
      title: `Benchmark Role ${i}`,
      company: `benchmark-${runId}`,
      location: 'Remote',
      url,
      source: 'benchmark',
      status: 'discovered',
      content_hash: canonicalJobHash({ url }),
    };
  });
}

function requireEnv(env = process.env) {
  const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'BENCHMARK_USER_ID'];
  const missing = required.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing required env: ${missing.join(', ')}`);
  }
  return {
    url: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    userId: env.BENCHMARK_USER_ID,
  };
}

async function assertQueueQuiet(supabase, runId) {
  const { data, error } = await supabase
    .from('ingestion_jobs')
    .select('id, source_token')
    .in('status', ['pending', 'failed'])
    .lte('next_retry_at', new Date().toISOString());
  if (error) throw error;
  const foreign = (data || []).filter((row) => !String(row.source_token).startsWith(`benchmark-${runId}`));
  if (foreign.length > 0) {
    throw new Error(
      `${foreign.length} due ingestion job(s) already in queue; ` +
      'claim_ingestion_job is global, so benchmark would claim real work. Run when quiet.',
    );
  }
}

async function claimPhase(supabase, runId) {
  const latencies = [];
  const claimedIds = [];

  async function worker(workerIndex) {
    for (;;) {
      const started = performance.now();
      const { data, error } = await supabase.rpc('claim_ingestion_job', {
        p_worker_id: `benchmark-${runId}-w${workerIndex}`,
      });
      const elapsed = performance.now() - started;
      if (error) throw error;
      const job = Array.isArray(data) ? data[0] : data;
      if (!job) return;
      if (!String(job.source_token).startsWith(`benchmark-${runId}`)) {
        throw new Error(`Claimed non-benchmark job ${job.id}; aborting to avoid touching real work.`);
      }
      latencies.push(elapsed);
      claimedIds.push(job.id);
    }
  }

  await Promise.all(Array.from({ length: WORKER_COUNT }, (_, i) => worker(i)));
  return { latencies, claimedIds };
}

async function dlqPhase(supabase, userId, runId) {
  // Jobs one attempt below the cap: the claim increments attempts to
  // max_attempts, then a simulated handler failure must dead-letter them
  // (same transition processNextIngestionJob makes on exhausted attempts).
  const rows = Array.from({ length: DLQ_COUNT }, (_, i) => ({
    user_id: userId,
    source_type: 'benchmark',
    source_token: `benchmark-${runId}-dlq-${i}`,
    company: `benchmark-${runId}`,
    status: 'pending',
    attempts: 4,
    max_attempts: 5,
  }));
  const { data: inserted, error } = await supabase.from('ingestion_jobs').insert(rows).select('id');
  if (error) throw error;
  const ids = inserted.map((row) => row.id);

  let deadLettered = 0;
  for (let i = 0; i < DLQ_COUNT; i += 1) {
    const { data, error: claimError } = await supabase.rpc('claim_ingestion_job', {
      p_worker_id: `benchmark-${runId}-dlq`,
    });
    if (claimError) throw claimError;
    const job = Array.isArray(data) ? data[0] : data;
    if (!job || !ids.includes(job.id)) {
      throw new Error('DLQ phase claimed an unexpected job; aborting.');
    }
    const exhausted = job.attempts >= (job.max_attempts || 5);
    const { error: updateError } = await supabase
      .from('ingestion_jobs')
      .update({
        status: exhausted ? 'dead_letter' : 'failed',
        last_error: 'benchmark simulated handler failure',
        locked_at: null,
        locked_by: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id);
    if (updateError) throw updateError;
    if (exhausted) deadLettered += 1;
  }
  return { attempted: DLQ_COUNT, dead_lettered: deadLettered, simulated_handler_failure: true };
}

async function cleanup(supabase, userId, runId) {
  const results = {};
  const queue = await supabase
    .from('ingestion_jobs')
    .delete()
    .eq('user_id', userId)
    .like('source_token', `benchmark-${runId}%`);
  results.ingestion_jobs_deleted = !queue.error;
  const jobs = await supabase
    .from('jobs')
    .delete()
    .eq('user_id', userId)
    .eq('company', `benchmark-${runId}`);
  results.jobs_deleted = !jobs.error;
  return results;
}

export async function runBenchmark(env = process.env) {
  const { url, serviceRoleKey, userId } = requireEnv(env);
  const supabase = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    await assertQueueQuiet(supabase, runId);

    const enqueueRows = Array.from({ length: JOB_COUNT }, (_, i) => ({
      user_id: userId,
      source_type: 'benchmark',
      source_token: `benchmark-${runId}-${i}`,
      company: `benchmark-${runId}`,
      status: 'pending',
    }));
    const enqueueStarted = performance.now();
    const { data: enqueued, error: enqueueError } = await supabase
      .from('ingestion_jobs')
      .insert(enqueueRows)
      .select('id');
    if (enqueueError) throw enqueueError;
    const enqueueMs = performance.now() - enqueueStarted;

    const { latencies, claimedIds } = await claimPhase(supabase, runId);
    const doubleClaims = findDoubleClaims(claimedIds);

    // Dedupe proof: same 50 rows upserted twice, second pass must add 0.
    const jobRows = benchmarkJobRows(userId, runId);
    const first = await supabase
      .from('jobs')
      .upsert(jobRows, { onConflict: 'user_id,content_hash', ignoreDuplicates: true })
      .select('id');
    if (first.error) throw first.error;
    const second = await supabase
      .from('jobs')
      .upsert(jobRows, { onConflict: 'user_id,content_hash', ignoreDuplicates: true })
      .select('id');
    if (second.error) throw second.error;
    const { count: storedCount, error: countError } = await supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('company', `benchmark-${runId}`);
    if (countError) throw countError;

    const dlq = await dlqPhase(supabase, userId, runId);

    const result = {
      run_id: runId,
      measured_at: new Date().toISOString(),
      enqueue: { jobs: enqueued.length, total_ms: Math.round(enqueueMs * 100) / 100 },
      claim: {
        workers: WORKER_COUNT,
        claimed: claimedIds.length,
        expected: JOB_COUNT,
        double_claims: doubleClaims.length,
        latency: summarizeLatencies(latencies),
      },
      dedupe: {
        rows_per_pass: JOB_COUNT,
        first_pass_inserted: (first.data || []).length,
        second_pass_inserted: (second.data || []).length,
        stored_rows: storedCount,
        duplicates: storedCount - JOB_COUNT,
      },
      dlq,
    };

    const failures = [];
    if (claimedIds.length !== JOB_COUNT) failures.push(`claimed ${claimedIds.length}/${JOB_COUNT}`);
    if (doubleClaims.length > 0) failures.push(`${doubleClaims.length} double-claim(s)`);
    if (result.dedupe.second_pass_inserted !== 0) failures.push('second upsert inserted rows');
    if (result.dedupe.duplicates !== 0) failures.push(`${result.dedupe.duplicates} duplicate job row(s)`);
    if (dlq.dead_lettered !== DLQ_COUNT) failures.push(`dead_lettered ${dlq.dead_lettered}/${DLQ_COUNT}`);
    result.pass = failures.length === 0;
    result.failures = failures;
    return result;
  } finally {
    const cleaned = await cleanup(supabase, userId, runId).catch(() => ({
      ingestion_jobs_deleted: false,
      jobs_deleted: false,
    }));
    console.error(`cleanup: ${JSON.stringify(cleaned)} (run ${runId})`);
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  runBenchmark()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.pass ? 0 : 1);
    })
    .catch((err) => {
      console.error(`benchmark failed: ${err.message}`);
      process.exit(1);
    });
}
