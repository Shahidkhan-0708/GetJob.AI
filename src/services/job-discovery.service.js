import { canonicalJobHash } from '../utils/job-hash.js';
import { fetchWithRetry } from '../utils/retry.js';
import { logger } from '../utils/logger.js';

export const DEFAULT_DISCOVERY_SOURCES = [
  { type: 'greenhouse', token: 'stripe', company: 'Stripe' },
  { type: 'greenhouse', token: 'vercel', company: 'Vercel' },
  { type: 'greenhouse', token: 'figma', company: 'Figma' },
  { type: 'greenhouse', token: 'gitlab', company: 'GitLab' },
  { type: 'greenhouse', token: 'openai', company: 'OpenAI' },
  { type: 'greenhouse', token: 'razorpay', company: 'Razorpay' },
  { type: 'greenhouse', token: 'postman', company: 'Postman' },
  { type: 'greenhouse', token: 'hashicorp', company: 'HashiCorp' },
  { type: 'lever', token: 'spotify', company: 'Spotify' },
  { type: 'lever', token: 'palantir', company: 'Palantir' },
  { type: 'lever', token: 'datadog', company: 'Datadog' },
  { type: 'lever', token: 'twitch', company: 'Twitch' },
  { type: 'ashby', token: 'ramp', company: 'Ramp' },
  { type: 'ashby', token: 'linear', company: 'Linear' },
  { type: 'ashby', token: 'cursor', company: 'Cursor' },
  { type: 'ashby', token: 'replit', company: 'Replit' },
];

function matchesRoleAndLocation(title, location, roleKeywords, locationKeyword) {
  const titleLower = (title || '').toLowerCase();
  if (!roleKeywords.some((kw) => titleLower.includes(kw))) return false;
  if (locationKeyword
    && !(location || '').toLowerCase().includes(locationKeyword)
    && !titleLower.includes(locationKeyword)) return false;
  return true;
}

/**
 * Fetch matching postings from one ATS board. Throws after retries are
 * exhausted so callers can record the failure (dead-letter path) instead
 * of silently treating an outage as "no jobs found".
 */
export async function discoverJobsFromSource(source, { role = '', location = '' } = {}) {
  const roleKeywords = role.toLowerCase().split(/\s+/).filter(Boolean);
  const locationKeyword = location.toLowerCase().trim();
  const jobs = [];

  if (source.type === 'greenhouse') {
    const resp = await fetchWithRetry(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(source.token)}/jobs?content=true`,
      { headers: { Accept: 'application/json' } },
    );
    if (!resp.ok) throw new Error(`Greenhouse ${source.token} responded HTTP ${resp.status}`);
    const data = await resp.json();
    for (const j of data.jobs || []) {
      const locName = j.location?.name || '';
      if (!matchesRoleAndLocation(j.title, locName, roleKeywords, locationKeyword)) continue;
      jobs.push({
        title: j.title,
        company: source.company,
        location: locName || 'Remote / Unspecified',
        url: j.absolute_url,
        description: (j.content || '').replace(/<[^>]+>/g, ' ').slice(0, 4000).trim(),
        source: 'Greenhouse',
      });
    }
  } else if (source.type === 'lever') {
    const resp = await fetchWithRetry(
      `https://api.lever.co/v0/postings/${encodeURIComponent(source.token)}?mode=json`,
      { headers: { Accept: 'application/json' } },
    );
    if (!resp.ok) throw new Error(`Lever ${source.token} responded HTTP ${resp.status}`);
    const data = await resp.json();
    for (const j of (Array.isArray(data) ? data : [])) {
      const locName = j.categories?.location || '';
      if (!matchesRoleAndLocation(j.text, locName, roleKeywords, locationKeyword)) continue;
      jobs.push({
        title: j.text,
        company: source.company,
        location: locName || 'Remote / Unspecified',
        url: j.hostedUrl || j.applyUrl,
        description: (j.descriptionPlain || j.description || '').slice(0, 4000).trim(),
        source: 'Lever',
      });
    }
  } else if (source.type === 'ashby') {
    const resp = await fetchWithRetry(
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(source.token)}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!resp.ok) throw new Error(`Ashby ${source.token} responded HTTP ${resp.status}`);
    const data = await resp.json();
    for (const j of (data.jobs || [])) {
      const locName = j.location || j.secondaryLocations?.map((l) => l.location).join(', ') || '';
      if (!matchesRoleAndLocation(j.title, locName, roleKeywords, locationKeyword)) continue;
      jobs.push({
        title: j.title,
        company: source.company,
        location: locName || 'Remote / Unspecified',
        url: j.jobUrl || `https://jobs.ashbyhq.com/${source.token}/${j.id}`,
        description: (j.descriptionPlain || '').slice(0, 4000).trim(),
        source: 'Ashby',
      });
    }
  } else {
    throw new Error(`Unsupported discovery source type: ${source.type}`);
  }

  return jobs;
}

function isMissingContentHashColumn(error) {
  const text = `${error?.code || ''} ${error?.message || ''}`;
  return text.includes('content_hash') || text.includes('42P10') || text.includes('PGRST204');
}

/**
 * Idempotently save discovered jobs for a user. Dedupe is enforced by the
 * unique (user_id, content_hash) index: concurrent or repeated ingestion
 * inserts each posting at most once (ON CONFLICT DO NOTHING via
 * ignoreDuplicates). Falls back to check-then-insert with a loud warning
 * if the migration has not been applied yet.
 */
export async function saveDiscoveredJobs(supabase, userId, discoveredJobs, { limit = 30 } = {}) {
  const seen = new Set();
  const rows = [];
  for (const job of discoveredJobs) {
    const contentHash = canonicalJobHash(job);
    if (seen.has(contentHash)) continue;
    seen.add(contentHash);
    rows.push({
      user_id: userId,
      title: job.title,
      company: job.company,
      location: job.location,
      url: job.url,
      description: job.description,
      source: job.source,
      status: 'discovered',
      content_hash: contentHash,
    });
    if (rows.length >= limit) break;
  }
  if (rows.length === 0) return { saved: [], duplicatesSkipped: discoveredJobs.length };

  const { data, error } = await supabase
    .from('jobs')
    .upsert(rows, { onConflict: 'user_id,content_hash', ignoreDuplicates: true })
    .select();

  if (!error) {
    const saved = data || [];
    return { saved, duplicatesSkipped: discoveredJobs.length - saved.length };
  }

  if (!isMissingContentHashColumn(error)) throw error;

  logger.warn('jobs.content_hash missing — apply db/migrations/20240101001300_ingestion_jobs.sql. Falling back to check-then-insert dedupe.');
  const saved = [];
  for (const row of rows) {
    const { content_hash: _ignored, ...legacyRow } = row;
    const { data: existing } = await supabase
      .from('jobs')
      .select('id')
      .eq('user_id', userId)
      .eq('company', row.company)
      .eq('title', row.title)
      .limit(1);
    if (existing && existing.length > 0) continue;
    const { data: inserted, error: insertError } = await supabase
      .from('jobs')
      .insert(legacyRow)
      .select()
      .single();
    if (!insertError && inserted) saved.push(inserted);
  }
  return { saved, duplicatesSkipped: discoveredJobs.length - saved.length };
}
