import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  chunkJob,
  retrieve,
  generateAnswer,
  verifyCitations,
  searchWithRagCache,
} from '../src/lib/retrieval.js';
import { ingestListings, split } from '../src/lib/ingest.js';
import { buildCacheKey, cache, handoffQueue, checkRateLimit, resetRateLimitsForTest } from '../src/lib/cache.js';
import { expandBilingualQuery } from '../src/lib/hindi.js';
import { EVAL_QUERIES } from '../src/data/evalQueries.js';
import { JOB_CORPUS } from '../src/data/jobCorpus.js';
import { getWalStats } from '../src/lib/wal.js';
import { app } from '../src/server.js';

test('RAG Part A/E: chunkJob enforces <= 300 tokens and preserves source_url', () => {
  const longDesc = Array.from({ length: 450 }, (_, i) => `token${i}`).join(' ');
  const chunk = chunkJob({
    id: 'test-1',
    title: 'Backend Engineer',
    company: 'Acme',
    skills: ['Node.js', 'PostgreSQL'],
    description: longDesc,
    url: 'https://example.com/job/1',
  });
  assert.ok(chunk.tokenCount <= 300, `Expected <= 300 tokens, got ${chunk.tokenCount}`);
  assert.equal(chunk.source_url, 'https://example.com/job/1');
});

test('RAG Part A/E: retrieve supports bm25, vector, hybrid Top-K=5 and Hindi/Hinglish', async () => {
  for (const mode of ['bm25', 'vector', 'hybrid']) {
    const res = await retrieve('Node.js TypeScript PostgreSQL backend', { mode, topK: 5 });
    assert.ok(res.passages.length > 0 && res.passages.length <= 5);
    const pSum = res.passages.reduce((s, p) => s + p.p_z_given_x, 0);
    assert.ok(Math.abs(pSum - 1) < 0.02, `Expected P(z|x) sum ~1, got ${pSum}`);
  }

  const hindiExpanded = expandBilingualQuery('बेंगलुरु में बैकएंड पाइथन नौकरी');
  assert.equal(hindiExpanded.language, 'hindi');
  assert.ok(hindiExpanded.terms.includes('bengaluru'));
  assert.ok(hindiExpanded.terms.includes('backend'));
  assert.ok(hindiExpanded.terms.includes('python'));

  const hindiRes = await retrieve('बेंगलुरु में बैकएंड पाइथन नौकरी', { mode: 'hybrid', topK: 5 });
  assert.ok(hindiRes.passages.some((p) => p.id === 'job-backend-03'));

  const hinglishRes = await retrieve('mujhe bangalore mein nodejs backend naukri chahiye', { mode: 'hybrid', topK: 5 });
  assert.ok(hinglishRes.passages.some((p) => p.id === 'job-backend-01'));
});

test('RAG Part A: promptContextScore, citation check, offline honesty, and refusal on out-of-scope', async () => {
  const res = await retrieve('search engineer hybrid retrieval ranking llm evaluation', { mode: 'hybrid', topK: 5 });
  const gen = await generateAnswer('search engineer hybrid retrieval ranking llm evaluation', res.passages);
  assert.equal(gen.grounded, true);
  assert.equal(gen.llmUsed, false);
  assert.equal(gen.llmFaithfulness, null);
  assert.equal(gen.llmLatencyMs, null);
  assert.ok(gen.templateCitationCoverage === 1);
  assert.ok(gen.promptContextScore > 0 && gen.promptContextScore <= 1);

  const ungroundedCheck = verifyCitations('Line without citation\nSecond line [0]', res.passages.length);
  assert.equal(ungroundedCheck.grounded, false);

  const oosRes = await retrieve('Butter chicken recipe', { mode: 'hybrid', topK: 5 });
  const oosGen = await generateAnswer('Butter chicken recipe', oosRes.passages);
  assert.match(oosGen.answer, /Not found in retrieved jobs/i);
});

test('MapReduce Part B: splits 1000 listings into chunks of 100 and reassigns on worker crash', async () => {
  const listings1000 = Array.from({ length: 1000 }, (_, i) => ({
    ...JOB_CORPUS[i % JOB_CORPUS.length],
    id: `mr-${i}`,
    title: `${JOB_CORPUS[i % JOB_CORPUS.length].title} #${i}`,
  }));

  const chunks = split(listings1000, 100);
  assert.equal(chunks.length, 10);

  const result = await ingestListings(listings1000, {
    chunkSize: 100,
    simulateCrashChunkIndex: 3,
    updateCorpus: false,
  });

  assert.equal(result.summary.totalListings, 1000);
  assert.equal(result.summary.totalChunks, 10);
  assert.equal(result.summary.completedChunks, 10);
  assert.equal(result.summary.reassignedChunks, 1);
  assert.equal(result.summary.deadLetterChunks, 0);
});

test('Dynamo Part C: SHA-256 cache HIT/MISS, Hinted Handoff, WAL & rate limiter', async () => {
  cache.clear();
  handoffQueue.clear();
  resetRateLimitsForTest();

  const k1 = buildCacheKey('  Node.JS Backend  ', 'hybrid');
  const k2 = buildCacheKey('node js backend', 'hybrid');
  assert.equal(k1.length, 64);
  assert.notEqual(k1, k2); // normalized punctuation vs spaces

  const first = await searchWithRagCache('Node.js TypeScript PostgreSQL', { mode: 'hybrid' });
  assert.equal(first.cacheStatus, 'MISS');
  assert.equal(first.cacheHeader, 'X-Cache: MISS');

  const second = await searchWithRagCache('  node.js   typescript postgresql ', { mode: 'hybrid' });
  assert.equal(second.cacheStatus, 'HIT');
  assert.equal(second.cacheHeader, 'X-Cache: HIT');

  const failedOutage = await searchWithRagCache('RAG LLM engineer', {
    mode: 'hybrid',
    simulateLlmFailure: true,
    skipCache: true,
  });
  assert.equal(failedOutage.fallback, true);
  assert.ok(handoffQueue.getStatus().pendingCount >= 1);

  const wal = getWalStats();
  assert.ok(wal.walSizeBytes > 0);
  assert.ok(wal.entryCount > 0);

  const rl1 = checkRateLimit('test-ip', { maxRequests: 2, windowMs: 60000 });
  const rl2 = checkRateLimit('test-ip', { maxRequests: 2, windowMs: 60000 });
  const rl3 = checkRateLimit('test-ip', { maxRequests: 2, windowMs: 60000 });
  assert.equal(rl1.allowed, true);
  assert.equal(rl2.allowed, true);
  assert.equal(rl3.allowed, false);
});

test('Evals Part F: 120-job corpus & 60-Q breakdown (20 Backend, 20 AI, 10 Mixed, 5 Adversarial, 5 Out-of-scope)', () => {
  assert.equal(JOB_CORPUS.length, 120);
  assert.equal(EVAL_QUERIES.length, 60);
  const count = (cat) => EVAL_QUERIES.filter((q) => q.category === cat).length;
  assert.equal(count('Backend'), 20);
  assert.equal(count('AI'), 20);
  assert.equal(count('Mixed'), 10);
  assert.equal(count('Adversarial'), 5);
  assert.equal(count('Out-of-scope'), 5);
});

test('HTTP API: /api/rag/search sets X-Cache header and /jobs/:id, /outreach/draft, /evals, /metrics respond', async () => {
  cache.clear();
  resetRateLimitsForTest();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const missRes = await fetch(`${baseUrl}/api/rag/search?q=Node.js%20PostgreSQL&mode=hybrid`);
    assert.equal(missRes.status, 200);
    assert.equal(missRes.headers.get('x-cache'), 'MISS');
    const missJson = await missRes.json();
    assert.equal(missJson.cacheStatus, 'MISS');
    assert.equal(missJson.vectorBackend, 'local-384d-fallback');
    assert.equal(missJson.promptGrounding.strategy, 'top5-single-pass-prompting');
    assert.ok(missJson.results.length > 0 && missJson.results.length <= 5);

    const hitRes = await fetch(`${baseUrl}/api/rag/search?q=Node.js%20PostgreSQL&mode=hybrid`);
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers.get('x-cache'), 'HIT');

    const staleRes = await fetch(`${baseUrl}/api/rag/jobs/job-backend-06`);
    assert.equal(staleRes.status, 200);
    const staleJson = await staleRes.json();
    assert.equal(staleJson.whyMatched.freshnessWarning, true);
    assert.ok(staleJson.whyMatched.topSkills.length > 0 && staleJson.whyMatched.topSkills.length <= 3);

    const outreachRes = await fetch(`${baseUrl}/api/rag/outreach/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: 'job-backend-01', simulateLlmFailure: true }),
    });
    assert.equal(outreachRes.status, 200);
    const outreachJson = await outreachRes.json();
    assert.equal(outreachJson.grounded, true);
    assert.equal(outreachJson.fallback, true);

    const evalsRes = await fetch(`${baseUrl}/api/rag/evals`);
    assert.equal(evalsRes.status, 200);
    const evalsJson = await evalsRes.json();
    assert.equal(evalsJson.totalQueries, 60);
    assert.equal(evalsJson.corpusSize, 120);
    assert.equal(evalsJson.summary.llmFaithfulness, null);
    assert.equal(evalsJson.summary.llmP95Ms, null);

    const metricsRes = await fetch(`${baseUrl}/api/rag/metrics`);
    assert.equal(metricsRes.status, 200);
    const metricsJson = await metricsRes.json();
    assert.ok(metricsJson.walSizeBytes > 0);
    assert.ok(typeof metricsJson.cacheHitRate === 'number');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
