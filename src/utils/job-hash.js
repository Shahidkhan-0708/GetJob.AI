import { createHash } from 'crypto';

const TRACKING_PARAMS = /^(utm_|gh_|ref$|source$|tracking)/i;

/**
 * Normalize a job posting URL so the same posting reached through tracking
 * links hashes identically: lowercase host, drop tracking params and
 * fragments, sort remaining params, strip trailing slash.
 */
export function normalizeJobUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const url = new URL(rawUrl.trim());
    url.protocol = url.protocol.toLowerCase();
    url.hostname = url.hostname.toLowerCase();
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * SHA-256 dedupe key for a discovered job. URL is the strongest identity;
 * title+company+location is the fallback when no URL is present.
 * Stored in jobs.content_hash with a unique (user_id, content_hash) index,
 * so concurrent ingestion runs cannot create duplicates.
 */
export function canonicalJobHash(job = {}) {
  const url = normalizeJobUrl(job.url);
  const basis = url
    ? `url:${url}`
    : `job:${normalizeText(job.title)}|${normalizeText(job.company)}|${normalizeText(job.location)}`;
  return createHash('sha256').update(basis).digest('hex');
}
