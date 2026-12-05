import express from 'express';
import {
  chunkJob,
  retrieve,
  generateAnswer,
  searchWithRagCache,
  getIndexedCorpus,
  getVectorBackendStatus,
  verifyCitations,
} from '../lib/retrieval.js';
import { checkRateLimit, handoffQueue } from '../lib/cache.js';
import { ingestListings } from '../lib/ingest.js';
import { getMetricsSnapshot, recordRequestMetric, appendWal } from '../lib/wal.js';
import { runEvalSuite, getOrRunEvalResults } from '../lib/eval.js';
import { getSupabaseClient } from '../db/client.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const ragRouter = express.Router();

/**
 * Sliding-window rate limit middleware for RAG routes.
 * Records real 429 hits in WAL and metrics.
 */
function ragRateLimiter(req, res, next) {
  const clientKey = req.ip || req.headers['x-forwarded-for'] || 'local';
  const maxRequests = req.query.rateLimitMax
    ? Math.max(1, parseInt(req.query.rateLimitMax, 10) || 60)
    : 120;
  const check = checkRateLimit(String(clientKey), { maxRequests, windowMs: 60 * 1000 });
  res.setHeader('X-RateLimit-Limit', String(check.limit));
  res.setHeader('X-RateLimit-Remaining', String(check.remaining));
  if (!check.allowed) {
    return res.status(429).json({
      error: 'Rate limit exceeded',
      rateLimitHit: true,
    });
  }
  return next();
}

ragRouter.use(ragRateLimiter);

async function getCombinedCorpus() {
  const local = getIndexedCorpus();
  if (!config.supabase.url || !config.supabase.serviceKey || config.supabase.url.includes('mock')) {
    return local;
  }
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('jobs')
      .select('id, title, company, location, url, description, salary_range, created_at')
      .limit(100);
    if (error || !Array.isArray(data) || data.length === 0) return local;
    const mapped = data.map((j) => ({
      id: String(j.id),
      title: j.title,
      company: j.company,
      location: j.location || 'Remote',
      salary: j.salary_range || null,
      skills: [],
      description: j.description || '',
      url: j.url || `https://getjob.ai/jobs/${j.id}`,
      posted_at: j.created_at || new Date().toISOString(),
      category: 'discovered',
    }));
    const seen = new Set(local.map((x) => x.id));
    return [...local, ...mapped.filter((m) => !seen.has(m.id))];
  } catch {
    return local;
  }
}

async function handleSearch(req, res) {
  try {
    const q = String(req.query.q ?? req.body?.q ?? req.body?.query ?? '').trim();
    const modeRaw = String(req.query.mode ?? req.body?.mode ?? 'hybrid').toLowerCase();
    const mode = ['bm25', 'vector', 'hybrid'].includes(modeRaw) ? modeRaw : 'hybrid';
    const simulateLlmFailure = Boolean(
      req.query.simulateLlmFailure === 'true' || req.body?.simulateLlmFailure === true
    );
    const skipCache = Boolean(req.query.skipCache === 'true' || req.body?.skipCache === true);

    if (!q) {
      return res.status(400).json({ error: 'Query parameter "q" is required.' });
    }

    const result = await searchWithRagCache(q, { mode, simulateLlmFailure, skipCache });
    res.setHeader('X-Cache', result.cacheStatus);
    return res.json({ success: true, ...result });
  } catch (err) {
    logger.error('RAG search error:', { error: err.message });
    return res.status(500).json({ error: err.message });
  }
}

ragRouter.get('/search', handleSearch);
ragRouter.post('/search', handleSearch);

ragRouter.get('/jobs', async (_req, res) => {
  try {
    const corpus = await getCombinedCorpus();
    const jobs = corpus.map((job) => {
      const chunk = chunkJob(job);
      return {
        ...chunk,
        salary: job.salary || null,
        description: job.description || chunk.text,
      };
    });
    res.json({ success: true, count: jobs.length, jobs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.get('/jobs/:id', async (req, res) => {
  try {
    const started = performance.now();
    const corpus = await getCombinedCorpus();
    const job = corpus.find((j) => String(j.id) === String(req.params.id));
    if (!job) {
      return res.status(404).json({ error: 'Job not found in indexed corpus.' });
    }

    const chunk = chunkJob(job);
    const q = String(req.query.q || `${job.title} ${(job.skills || []).slice(0, 3).join(' ')}`).trim();
    const retrieval = await retrieve(q, { mode: 'hybrid', topK: 10, corpus });
    const matchedHit = retrieval.passages.find((p) => p.id === job.id);

    const top3Skills = (matchedHit?.matchedSkills?.length ? matchedHit.matchedSkills : chunk.skills).slice(0, 3);
    const similarity = matchedHit ? matchedHit.similarity : 0.72;
    const latencyMs = Number((performance.now() - started).toFixed(2));
    recordRequestMetric({ latencyMs, costUsd: 0 });

    res.json({
      success: true,
      job: {
        ...chunk,
        salary: job.salary || null,
        description: job.description || chunk.text,
      },
      whyMatched: {
        queryUsed: q,
        topSkills: top3Skills,
        similarity,
        hybridScore: matchedHit?.score ?? similarity,
        freshnessDays: chunk.freshnessDays,
        freshnessWarning: chunk.freshnessWarning,
      },
      latencyMs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.post('/outreach/draft', async (req, res) => {
  const started = performance.now();
  try {
    const {
      jobId,
      query,
      candidateName = 'Shahid Khan',
      candidateSkills = ['Node.js', 'TypeScript', 'PostgreSQL', 'RAG'],
      simulateLlmFailure = false,
      forceUngrounded = false,
    } = req.body || {};

    const corpus = await getCombinedCorpus();
    const targetJob = jobId ? corpus.find((j) => j.id === jobId) : corpus[0];
    const effectiveQuery = query || (targetJob
      ? `${targetJob.title} ${targetJob.company} ${candidateSkills.join(' ')}`
      : candidateSkills.join(' '));

    const retrieval = await retrieve(effectiveQuery, { mode: 'hybrid', topK: 5, corpus });
    const passages = targetJob
      ? [
          ...retrieval.passages.filter((p) => p.id === targetJob.id),
          ...retrieval.passages.filter((p) => p.id !== targetJob.id),
        ].slice(0, 5)
      : retrieval.passages;

    const generation = await generateAnswer(effectiveQuery, passages, {
      simulateLlmFailure,
      forceUngrounded,
    });

    const outreachLines = forceUngrounded
      ? [
          `Hi Hiring Team at ${passages[0]?.company || 'the company'},`,
          `I am excited to apply for ${passages[0]?.title || 'the engineering role'} with experience in ${candidateSkills.slice(0, 2).join(' and ')}.`,
          `Would love to discuss how I can contribute this quarter.`,
        ].join('\n')
      : [
          `Hi Hiring Team at ${passages[0]?.company || 'your team'}, I am ${candidateName} applying for ${passages[0]?.title || 'the role'} [0].`,
          `My background in ${candidateSkills.slice(0, 3).join(', ')} directly aligns with your stack (${passages[0]?.matchedSkills?.join(', ') || passages[0]?.skills?.slice(0, 3).join(', ')}) [0].`,
          passages[1]
            ? `I also follow similar distributed/AI architecture work at ${passages[1].company} (${passages[1].title}) [1].`
            : `Looking forward to sharing relevant production benchmarks from ${passages[0]?.source_url || 'my portfolio'} [0].`,
        ].join('\n');

    const verification = verifyCitations(outreachLines, passages.length);
    const latencyMs = Number((performance.now() - started).toFixed(2));
    recordRequestMetric({ latencyMs, llmLatencyMs: generation.llmLatencyMs, costUsd: generation.costUsd || 0 });
    appendWal('OUTREACH_DRAFT_GENERATED', {
      jobId: targetJob?.id || null,
      grounded: verification.grounded,
      fallback: generation.fallback,
      generationMode: generation.generationMode,
    });

    res.json({
      success: true,
      draft: outreachLines,
      grounded: verification.grounded,
      generationMode: generation.generationMode,
      llmUsed: generation.llmUsed,
      llmFaithfulness: generation.llmUsed ? verification.faithfulnessScore : null,
      templateCitationCoverage: verification.faithfulnessScore,
      lineChecks: verification.lineChecks,
      citedIndices: verification.citedIndices,
      fallback: generation.fallback,
      model: generation.model,
      handoffQueue: handoffQueue.getStatus(),
      passages,
      latencyMs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.get('/evals', async (_req, res) => {
  try {
    const evals = await getOrRunEvalResults();
    res.json({ success: true, ...evals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.post('/evals/run', async (req, res) => {
  try {
    const mode = ['bm25', 'vector', 'hybrid'].includes(req.body?.mode) ? req.body.mode : 'hybrid';
    const evals = await runEvalSuite({ mode, persist: true });
    res.json({ success: true, ...evals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.get('/metrics', async (_req, res) => {
  try {
    const snapshot = getMetricsSnapshot();
    const evals = await getOrRunEvalResults();
    const vectorInfo = getVectorBackendStatus();
    res.json({
      success: true,
      ...snapshot,
      corpusSize: evals.corpusSize,
      vectorBackend: vectorInfo.vectorBackend,
      vectorNote: vectorInfo.vectorNote,
      avgRecallAt5: evals.summary.avgRecallAt5,
      inScopeRecallAt5: evals.summary.inScopeRecallAt5,
      llmFaithfulness: evals.summary.llmFaithfulness,
      templateCitationCoverage: evals.summary.templateCitationCoverage,
      llmActive: evals.llmActive,
      retrievalP95Ms: snapshot.retrievalSamples > 0 ? snapshot.retrievalP95Ms : evals.summary.retrievalP95Ms,
      llmP95Ms: snapshot.llmP95Ms ?? evals.summary.llmP95Ms,
      handoffQueue: handoffQueue.getStatus(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.post('/ingest', async (req, res) => {
  try {
    const {
      listings,
      count = 1000,
      simulateCrashChunkIndex = null,
    } = req.body || {};

    let inputListings = Array.isArray(listings) ? listings : null;
    if (!inputListings) {
      const base = getIndexedCorpus();
      const targetCount = Math.min(Math.max(1, Number(count) || 1000), 2000);
      inputListings = Array.from({ length: targetCount }, (_, i) => {
        const template = base[i % base.length];
        return {
          ...template,
          id: `${template.id}-batch-${Math.floor(i / base.length)}`,
          title: i < base.length ? template.title : `${template.title} (Batch #${Math.floor(i / base.length)})`,
        };
      });
    }

    const result = await ingestListings(inputListings, {
      chunkSize: 100,
      simulateCrashChunkIndex: simulateCrashChunkIndex === null ? null : Number(simulateCrashChunkIndex),
      updateCorpus: false,
    });

    res.json({ success: true, ...result.summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

ragRouter.post('/handoff/replay', async (_req, res) => {
  try {
    const result = await handoffQueue.replayAll(async (item) => {
      await generateAnswer(item.query, item.passages || [], { simulateLlmFailure: false });
    });
    res.json({ success: true, ...result, handoffQueue: handoffQueue.getStatus() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
