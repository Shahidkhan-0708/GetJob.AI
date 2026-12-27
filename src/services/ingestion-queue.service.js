import { getSupabaseClient } from '../db/client.js';
import { discoverJobsFromSource, saveDiscoveredJobs } from './job-discovery.service.js';
import { backoffMs } from '../utils/retry.js';
import { logger } from '../utils/logger.js';

/**
 * Postgres-backed ingestion queue (no Redis/BullMQ).
 *
 * State machine: pending -> processing -> completed
 *                              |  ^          (attempts < max_attempts)
 *                              v  |  failed, next_retry_at = now + backoff
 *                         dead_letter        (attempts >= max_attempts)
 *
 * Claiming is atomic via the claim_ingestion_job() SQL function
 * (FOR UPDATE SKIP LOCKED). Requires migration
 * db/migrations/20240101001300_ingestion_jobs.sql.
 */

export function nextRetryDelayMs(attempts) {
  // 30s, 60s, 120s, 240s, ... capped at 1h, with jitter.
  return backoffMs(attempts, { baseMs: 30000, maxMs: 3600000 });
}

export async function enqueueIngestionJobs(supabase, userId, sources, { role = '', location = '' } = {}) {
  const rows = sources.map((source) => ({
    user_id: userId,
    source_type: source.type,
    source_token: source.token,
    company: source.company,
    role_query: role,
    location_query: location,
    status: 'pending',
  }));
  const { data, error } = await supabase.from('ingestion_jobs').insert(rows).select();
  if (error) throw error;
  return data || [];
}

/** Default unit of work: scan one ATS board and save matches idempotently. */
export async function runIngestionJob(supabase, job) {
  const discovered = await discoverJobsFromSource(
    { type: job.source_type, token: job.source_token, company: job.company },
    { role: job.role_query || '', location: job.location_query || '' },
  );
  const { saved, duplicatesSkipped } = await saveDiscoveredJobs(supabase, job.user_id, discovered);
  return { found: discovered.length, saved: saved.length, duplicatesSkipped };
}

async function updateJob(supabase, id, patch) {
  const { error } = await supabase
    .from('ingestion_jobs')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

/**
 * Claim and process one due job. Returns null when the queue is empty.
 * `handler` and `now` are injectable for tests.
 */
export async function processNextIngestionJob({
  supabase = getSupabaseClient(),
  workerId = `worker-${process.pid}`,
  handler = runIngestionJob,
  now = () => new Date(),
} = {}) {
  const { data, error } = await supabase.rpc('claim_ingestion_job', { p_worker_id: workerId });
  if (error) throw error;
  const job = Array.isArray(data) ? data[0] : data;
  if (!job) return null;

  try {
    const result = await handler(supabase, job);
    await updateJob(supabase, job.id, {
      status: 'completed',
      result,
      last_error: null,
      locked_at: null,
      locked_by: null,
    });
    return { job, status: 'completed', result };
  } catch (err) {
    const exhausted = job.attempts >= (job.max_attempts || 5);
    const status = exhausted ? 'dead_letter' : 'failed';
    await updateJob(supabase, job.id, {
      status,
      last_error: String(err.message || err).slice(0, 2000),
      next_retry_at: new Date(now().getTime() + nextRetryDelayMs(job.attempts)).toISOString(),
      locked_at: null,
      locked_by: null,
    });
    logger.error(`Ingestion job ${job.id} (${job.source_type}/${job.source_token}) ${status} after attempt ${job.attempts}: ${err.message}`);
    return { job, status, error: err };
  }
}

/** Drain up to `maxJobs` due jobs. Stops early when the queue is empty. */
export async function processIngestionQueue({ maxJobs = 5, ...options } = {}) {
  const summary = { processed: 0, completed: 0, failed: 0, deadLetter: 0 };
  for (let i = 0; i < maxJobs; i += 1) {
    const outcome = await processNextIngestionJob(options);
    if (!outcome) break;
    summary.processed += 1;
    if (outcome.status === 'completed') summary.completed += 1;
    else if (outcome.status === 'dead_letter') summary.deadLetter += 1;
    else summary.failed += 1;
  }
  return summary;
}
