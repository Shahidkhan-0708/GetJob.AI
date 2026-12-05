/**
 * Simplified Dynamo-inspired SHA-256 cache + Hinted Handoff queue,
 * NOT a full Dynamo consistent-hashing ring.
 * Interactive consistent-hashing ring + sloppy quorum + vector clocks demo: /dynamo-demo
 */
import crypto from 'crypto';
import { normalizeQuery } from './hindi.js';
import { appendWal, recordRequestMetric } from './wal.js';

const DEFAULT_TTL_SECONDS = 600;
const DEFAULT_RATE_LIMIT_MAX = 60;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_HANDOFF_RETRIES = 3;

const store = new Map();
const handoffPending = [];
const handoffDeadLetters = [];
const handoffReplayed = [];
const rateWindows = new Map();

/**
 * Dynamo-inspired deterministic cache key: SHA-256 of normalized query (+ mode).
 */
export function buildCacheKey(query, mode = 'hybrid') {
  const normalized = normalizeQuery(query);
  const payload = `${mode}:${normalized}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export const cache = {
  async get(key) {
    const entry = store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      store.delete(key);
      appendWal('CACHE_EXPIRED', { key });
      return null;
    }
    return entry.value;
  },

  async set(key, value, { ttl = DEFAULT_TTL_SECONDS } = {}) {
    const expiresAt = Date.now() + ttl * 1000;
    appendWal('CACHE_SET', { key, ttl });
    store.set(key, { value, expiresAt, createdAt: Date.now() });
    return { key, ttl, expiresAt };
  },

  delete(key) {
    store.delete(key);
  },

  clear() {
    store.clear();
  },

  size() {
    return store.size;
  },
};

/**
 * Dynamo Hinted Handoff queue: stores failed LLM / primary write payloads
 * for asynchronous replay once the downstream recovers.
 */
export const handoffQueue = {
  async add({ query, fresh, reason = 'LLM unavailable' }) {
    const item = {
      id: crypto.randomUUID(),
      query,
      passageCount: Array.isArray(fresh) ? fresh.length : 0,
      passages: fresh,
      reason,
      attempts: 1,
      createdAt: new Date().toISOString(),
    };
    appendWal('HINTED_HANDOFF_ENQUEUED', { id: item.id, query, reason });
    handoffPending.push(item);
    return item;
  },

  async replayAll(handler) {
    const remaining = [];
    let replayedCount = 0;
    let deadLetteredCount = 0;

    while (handoffPending.length > 0) {
      const item = handoffPending.shift();
      try {
        await handler(item);
        replayedCount += 1;
        handoffReplayed.push({ id: item.id, query: item.query, replayedAt: new Date().toISOString() });
        appendWal('HINTED_HANDOFF_REPLAYED', { id: item.id });
      } catch (err) {
        item.attempts += 1;
        item.lastError = err.message;
        if (item.attempts >= MAX_HANDOFF_RETRIES) {
          handoffDeadLetters.push({ ...item, failedAt: new Date().toISOString() });
          deadLetteredCount += 1;
          recordRequestMetric({ deadLetterDelta: 1, latencyMs: 0 });
          appendWal('DEAD_LETTER_MOVED', { id: item.id, reason: err.message });
        } else {
          remaining.push(item);
        }
      }
    }

    handoffPending.push(...remaining);
    return { replayedCount, deadLetteredCount, pendingCount: handoffPending.length };
  },

  getStatus() {
    return {
      pendingCount: handoffPending.length,
      replayedCount: handoffReplayed.length,
      deadLetterCount: handoffDeadLetters.length,
      pending: handoffPending.slice(-10).map((i) => ({
        id: i.id,
        query: i.query,
        reason: i.reason,
        attempts: i.attempts,
        createdAt: i.createdAt,
      })),
      deadLetters: handoffDeadLetters.slice(-10).map((i) => ({
        id: i.id,
        query: i.query,
        reason: i.lastError || i.reason,
        attempts: i.attempts,
        failedAt: i.failedAt,
      })),
    };
  },

  clear() {
    handoffPending.length = 0;
    handoffDeadLetters.length = 0;
    handoffReplayed.length = 0;
  },
};

/**
 * Sliding-window rate limiter that records real 429 hits in WAL/metrics.
 */
export function checkRateLimit(
  clientKey = 'global',
  { maxRequests = DEFAULT_RATE_LIMIT_MAX, windowMs = DEFAULT_RATE_LIMIT_WINDOW_MS } = {}
) {
  const now = Date.now();
  const timestamps = (rateWindows.get(clientKey) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxRequests) {
    rateWindows.set(clientKey, timestamps);
    recordRequestMetric({ rateLimited: true, latencyMs: 1 });
    return { allowed: false, remaining: 0, limit: maxRequests };
  }
  timestamps.push(now);
  rateWindows.set(clientKey, timestamps);
  return { allowed: true, remaining: maxRequests - timestamps.length, limit: maxRequests };
}

export function resetRateLimitsForTest() {
  rateWindows.clear();
}
