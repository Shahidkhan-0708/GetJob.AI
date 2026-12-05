import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_LOGS_DIR = path.resolve(__dirname, '..', '..', 'logs');
const TMP_LOGS_DIR = '/tmp/getjob-rag-logs';

function resolveLogsDir() {
  const isServerless = Boolean(
    process.env.VERCEL ||
    process.env.VERCEL_SERVERLESS ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  const target = isServerless ? TMP_LOGS_DIR : REPO_LOGS_DIR;
  try {
    fs.mkdirSync(target, { recursive: true });
    return target;
  } catch {
    fs.mkdirSync(TMP_LOGS_DIR, { recursive: true });
    return TMP_LOGS_DIR;
  }
}

const LOGS_DIR = resolveLogsDir();
const WAL_PATH = path.join(LOGS_DIR, 'rag-wal.jsonl');
const METRICS_PATH = path.join(LOGS_DIR, 'rag-metrics.json');
const EVAL_RESULTS_PATH = path.join(LOGS_DIR, 'eval-results.json');

const DEFAULT_METRICS = {
  totalRequests: 0,
  cacheHits: 0,
  cacheMisses: 0,
  rateLimitHits: 0,
  deadLetterCount: 0,
  totalCostUsd: 0,
  llmCallCount: 0,
  retrievalLatenciesMs: [],
  llmLatenciesMs: [],
  mapReduceLastRun: null,
};

let walSeq = 0;

function readMetricsState() {
  try {
    if (!fs.existsSync(METRICS_PATH)) {
      return { ...DEFAULT_METRICS, retrievalLatenciesMs: [], llmLatenciesMs: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(METRICS_PATH, 'utf8'));
    return {
      ...DEFAULT_METRICS,
      ...parsed,
      retrievalLatenciesMs: Array.isArray(parsed.retrievalLatenciesMs) ? parsed.retrievalLatenciesMs : [],
      llmLatenciesMs: Array.isArray(parsed.llmLatenciesMs) ? parsed.llmLatenciesMs : [],
    };
  } catch {
    return { ...DEFAULT_METRICS, retrievalLatenciesMs: [], llmLatenciesMs: [] };
  }
}

function writeMetricsState(state) {
  const capped = {
    ...state,
    retrievalLatenciesMs: (state.retrievalLatenciesMs || []).slice(-500),
    llmLatenciesMs: (state.llmLatenciesMs || []).slice(-500),
  };
  fs.writeFileSync(METRICS_PATH, JSON.stringify(capped, null, 2), 'utf8');
  return capped;
}

/**
 * Append a Write-Ahead Log record before mutating durable state (Dynamo-inspired WAL).
 */
export function appendWal(eventType, payload = {}) {
  walSeq += 1;
  const entry = {
    seq: walSeq,
    ts: new Date().toISOString(),
    eventType,
    payload,
  };
  fs.appendFileSync(WAL_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

/**
 * Record real request telemetry after writing to the WAL.
 * Keeps retrieval-only latency strictly separate from live LLM latency.
 */
export function recordRequestMetric({
  cacheHit = null,
  latencyMs = 0,
  llmLatencyMs = null,
  costUsd = 0,
  rateLimited = false,
  deadLetterDelta = 0,
}) {
  appendWal('METRIC_RECORD', { cacheHit, latencyMs, llmLatencyMs, costUsd, rateLimited, deadLetterDelta });
  const state = readMetricsState();
  state.totalRequests += 1;
  if (cacheHit === true) state.cacheHits += 1;
  if (cacheHit === false) state.cacheMisses += 1;
  if (rateLimited) state.rateLimitHits += 1;
  if (deadLetterDelta !== 0) {
    state.deadLetterCount = Math.max(0, state.deadLetterCount + deadLetterDelta);
  }
  state.totalCostUsd = Number((state.totalCostUsd + costUsd).toFixed(8));
  if (typeof latencyMs === 'number' && latencyMs >= 0) {
    state.retrievalLatenciesMs.push(Number(latencyMs.toFixed(2)));
  }
  if (typeof llmLatencyMs === 'number' && llmLatencyMs > 0) {
    state.llmCallCount += 1;
    state.llmLatenciesMs.push(Number(llmLatencyMs.toFixed(2)));
  }
  return writeMetricsState(state);
}

/**
 * Persist summary of the most recent MapReduce ingest run.
 */
export function recordMapReduceSummary(summary) {
  appendWal('MAPREDUCE_SUMMARY', summary);
  const state = readMetricsState();
  state.mapReduceLastRun = summary;
  return writeMetricsState(state);
}

/**
 * Compute percentile from numeric samples.
 */
export function computePercentile(samples, percentile) {
  if (!samples || samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

/**
 * Read real WAL file size and recent entries.
 */
export function getWalStats(limit = 20) {
  if (!fs.existsSync(WAL_PATH)) {
    return { walPath: WAL_PATH, walSizeBytes: 0, entryCount: 0, recentEntries: [] };
  }
  const stat = fs.statSync(WAL_PATH);
  const lines = fs.readFileSync(WAL_PATH, 'utf8').split('\n').filter(Boolean);
  const recentEntries = lines
    .slice(-limit)
    .reverse()
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { raw: line };
      }
    });
  return {
    walPath: WAL_PATH,
    walSizeBytes: stat.size,
    entryCount: lines.length,
    recentEntries,
  };
}

/**
 * Return real aggregated metrics derived from logs and WAL.
 */
export function getMetricsSnapshot() {
  const state = readMetricsState();
  const wal = getWalStats(15);
  const totalLookups = state.cacheHits + state.cacheMisses;
  const cacheHitRate = totalLookups > 0 ? Number((state.cacheHits / totalLookups).toFixed(4)) : 0;
  const costPerReqUsd = state.llmCallCount > 0
    ? Number((state.totalCostUsd / state.llmCallCount).toFixed(6))
    : null;

  return {
    totalRequests: state.totalRequests,
    cacheHits: state.cacheHits,
    cacheMisses: state.cacheMisses,
    cacheHitRate,
    rateLimitHits: state.rateLimitHits,
    deadLetterCount: state.deadLetterCount,
    walSizeBytes: wal.walSizeBytes,
    walEntryCount: wal.entryCount,
    recentWal: wal.recentEntries,
    totalCostUsd: state.totalCostUsd,
    llmCallCount: state.llmCallCount,
    costPerReqUsd,
    retrievalP50Ms: computePercentile(state.retrievalLatenciesMs, 50),
    retrievalP95Ms: computePercentile(state.retrievalLatenciesMs, 95),
    retrievalSamples: state.retrievalLatenciesMs.length,
    llmP50Ms: state.llmLatenciesMs.length > 0 ? computePercentile(state.llmLatenciesMs, 50) : null,
    llmP95Ms: state.llmLatenciesMs.length > 0 ? computePercentile(state.llmLatenciesMs, 95) : null,
    mapReduceLastRun: state.mapReduceLastRun,
  };
}

export function getEvalResultsPath() {
  return EVAL_RESULTS_PATH;
}

export function saveEvalResults(payload) {
  appendWal('EVAL_SAVED', {
    corpusSize: payload.corpusSize,
    totalQueries: payload.totalQueries,
    avgRecallAt5: payload.summary?.avgRecallAt5,
    llmFaithfulness: payload.summary?.llmFaithfulness,
    retrievalP95Ms: payload.summary?.retrievalP95Ms,
  });
  fs.writeFileSync(EVAL_RESULTS_PATH, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

export function loadEvalResults() {
  try {
    if (!fs.existsSync(EVAL_RESULTS_PATH)) return null;
    return JSON.parse(fs.readFileSync(EVAL_RESULTS_PATH, 'utf8'));
  } catch {
    return null;
  }
}

export function resetLogsForTest() {
  for (const file of [WAL_PATH, METRICS_PATH]) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}
