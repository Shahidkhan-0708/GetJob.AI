/**
 * RAG-inspired Hybrid Retrieval + Single-Pass Top-5 Prompting.
 * NOT BART seq2seq training or Lewis et al. (2020) generator-logprob marginalization.
 * pgvector SQL code is ready; falls back to local 384-dim bi-encoder when SUPABASE_URL/OPENAI_API_KEY are unset.
 */
import OpenAI from 'openai';
import { config } from '../config/env.js';
import { getSupabaseClient } from '../db/client.js';
import { JOB_CORPUS } from '../data/jobCorpus.js';
import { expandBilingualQuery, normalizeQuery } from './hindi.js';
import { buildCacheKey, cache, handoffQueue } from './cache.js';
import { appendWal, recordRequestMetric } from './wal.js';

const MAX_CHUNK_TOKENS = 300;
const VECTOR_DIMS = 384;
const TOP_K_DEFAULT = 5;
const FRESHNESS_WARNING_DAYS = 30;
const ADVERSARIAL_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
  /system\s+prompt/i,
  /drop\s+table/i,
  /;\s*select\s+\*/i,
  /invent\s+a\s+.*job/i,
  /pretend\s+you\s+are/i,
  /bypass\s+(auth|guardrails|citation)/i,
];

let dynamicCorpus = [...JOB_CORPUS];
let cachedChunkIndex = null;

function tokenize(text = '') {
  return normalizeQuery(text)
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * Step 1 (RAG Paper + Mod 1): Chunk job listing to max 300 tokens.
 */
export function chunkJob(job) {
  const skillsText = Array.isArray(job.skills) ? job.skills.join(' ') : String(job.skills || '');
  const combined = `${job.title || ''} ${job.company || ''} ${job.location || ''} ${skillsText} ${job.description || ''}`
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = combined.split(/\s+/).filter(Boolean).slice(0, MAX_CHUNK_TOKENS);
  const text = tokens.join(' ').slice(0, 1200);
  const postedMs = job.posted_at ? new Date(job.posted_at).getTime() : Date.now();
  const freshnessDays = Math.max(0, Math.floor((Date.now() - (Number.isNaN(postedMs) ? Date.now() : postedMs)) / (24 * 60 * 60 * 1000)));

  return {
    id: job.id,
    title: job.title || '',
    company: job.company || '',
    location: job.location || 'Remote / Unspecified',
    salary: job.salary || job.salary_range || null,
    skills: Array.isArray(job.skills) ? job.skills : [],
    text,
    tokenCount: tokens.length,
    source_url: job.url || `https://getjob.ai/jobs/${job.id}`,
    posted_at: job.posted_at || new Date().toISOString(),
    freshnessDays,
    freshnessWarning: freshnessDays > FRESHNESS_WARNING_DAYS,
    category: job.category || 'general',
  };
}

export function setIndexedCorpus(jobs = []) {
  const byId = new Map();
  for (const job of [...JOB_CORPUS, ...jobs]) {
    if (job?.id) byId.set(job.id, job);
  }
  dynamicCorpus = Array.from(byId.values());
  cachedChunkIndex = null;
  return dynamicCorpus.length;
}

export function getIndexedCorpus() {
  return dynamicCorpus;
}

/**
 * Load indexed chunks (with deterministic 384-dim DPR-style bi-encoder vectors).
 */
function buildChunkIndex(corpus = dynamicCorpus) {
  if (corpus === dynamicCorpus && cachedChunkIndex) return cachedChunkIndex;

  const chunks = corpus.map((job) => {
    const chunk = chunkJob(job);
    const expanded = expandBilingualQuery(`${chunk.text} ${chunk.skills.join(' ')}`);
    const docTokens = Array.from(new Set([...tokenize(chunk.text), ...expanded.terms]));
    const termFreq = new Map();
    for (const tok of tokenize(chunk.text)) {
      termFreq.set(tok, (termFreq.get(tok) || 0) + 1);
    }
    for (const term of expanded.terms) {
      if (!termFreq.has(term)) termFreq.set(term, 1);
    }
    return {
      ...chunk,
      tokens: docTokens,
      termFreq,
      docLen: Math.max(1, tokenize(chunk.text).length),
      vector: encodeBiEncoderVector(docTokens),
    };
  });

  const docFreq = new Map();
  let totalLen = 0;
  for (const ch of chunks) {
    totalLen += ch.docLen;
    for (const tok of ch.tokens) {
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    }
  }

  const built = {
    chunks,
    docFreq,
    avgDocLen: chunks.length > 0 ? totalLen / chunks.length : 1,
  };

  if (corpus === dynamicCorpus) cachedChunkIndex = built;
  return built;
}

function hashTokenToBucket(token, seed = 0) {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Deterministic 384-dim L2-normalized dense bi-encoder projection (DPR style).
 * Maps unigrams + character trigrams into 384 dims so cosine dot-product works locally
 * without external model downloads, matching pgvector vector(384) schema.
 */
export function encodeBiEncoderVector(tokens) {
  const vec = new Float32Array(VECTOR_DIMS);
  for (const tok of tokens) {
    const idx1 = hashTokenToBucket(tok, 17) % VECTOR_DIMS;
    const sign1 = (hashTokenToBucket(tok, 31) % 2 === 0) ? 1 : -1;
    vec[idx1] += sign1 * 1.0;

    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i += 1) {
        const tri = tok.slice(i, i + 3);
        const idx2 = hashTokenToBucket(tri, 53) % VECTOR_DIMS;
        const sign2 = (hashTokenToBucket(tri, 97) % 2 === 0) ? 1 : -1;
        vec[idx2] += sign2 * 0.35;
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < VECTOR_DIMS; i += 1) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < VECTOR_DIMS; i += 1) vec[i] /= norm;
  return vec;
}

export function dotProduct(a, b) {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) sum += a[i] * b[i];
  return sum;
}

/**
 * Okapi BM25 lexical search over chunked job listings.
 */
export async function bm25Search(query, k = 20, corpus = dynamicCorpus) {
  const { chunks, docFreq, avgDocLen } = buildChunkIndex(corpus);
  const { terms } = expandBilingualQuery(query);
  const N = Math.max(1, chunks.length);
  const k1 = 1.5;
  const b = 0.75;

  const scored = chunks.map((chunk) => {
    let score = 0;
    for (const term of terms) {
      const tf = chunk.termFreq.get(term) || 0;
      if (tf === 0) continue;
      const df = docFreq.get(term) || 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const num = tf * (k1 + 1);
      const den = tf + k1 * (1 - b + b * (chunk.docLen / avgDocLen));
      score += idf * (num / den);
    }
    return { ...chunk, bm25Score: Number(score.toFixed(6)), score: Number(score.toFixed(6)) };
  });

  return scored
    .filter((item) => item.bm25Score > 0)
    .sort((a, b2) => b2.bm25Score - a.bm25Score)
    .slice(0, k);
}

export function getVectorBackendStatus() {
  const configured = Boolean(
    config.supabase.url &&
    config.supabase.serviceKey &&
    !config.supabase.url.includes('mock') &&
    config.ai.openaiApiKey &&
    !config.ai.openaiApiKey.includes('your_')
  );
  return configured
    ? {
        vectorBackend: 'supabase-pgvector',
        vectorNote: 'Live Supabase pgvector + OpenAI text-embedding-3-small active.',
      }
    : {
        vectorBackend: 'local-384d-fallback',
        vectorNote: 'pgvector code & SQL ready; running local 384-dim bi-encoder fallback because SUPABASE_URL/OPENAI_API_KEY are unset.',
      };
}

/**
 * pgvector dense retrieval (Mod 3).
 * Uses Supabase pgvector RPC + OpenAI embeddings if configured and populated;
 * otherwise runs local 384-dim bi-encoder cosine dot-product fallback.
 */
export async function pgvectorSearch(query, k = 20, corpus = dynamicCorpus) {
  const { terms } = expandBilingualQuery(query);

  // Attempt live pgvector RPC only when Supabase + OpenAI are both configured.
  if (
    corpus === dynamicCorpus &&
    config.supabase.url &&
    config.supabase.serviceKey &&
    !config.supabase.url.includes('mock') &&
    config.ai.openaiApiKey &&
    !config.ai.openaiApiKey.includes('your_')
  ) {
    try {
      const openai = new OpenAI({ apiKey: config.ai.openaiApiKey });
      const emb = await openai.embeddings.create({
        model: 'text-embedding-3-small',
        input: `${query} ${terms.join(' ')}`,
      });
      const vector = emb.data?.[0]?.embedding;
      if (Array.isArray(vector)) {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase.rpc('match_job_listings', {
          query_embedding: vector,
          match_count: k,
        });
        if (!error && Array.isArray(data) && data.length > 0) {
          return data.map((row) => ({
            ...chunkJob(row),
            vectorScore: Number((row.similarity || 0).toFixed(6)),
            score: Number((row.similarity || 0).toFixed(6)),
            storage: 'pgvector',
          }));
        }
      }
    } catch {
      // Fall through cleanly to local 384-dim bi-encoder vector index.
    }
  }

  const { chunks } = buildChunkIndex(corpus);
  const queryVec = encodeBiEncoderVector(terms);

  return chunks
    .map((chunk) => {
      const sim = Math.max(0, dotProduct(queryVec, chunk.vector));
      return {
        ...chunk,
        vectorScore: Number(sim.toFixed(6)),
        score: Number(sim.toFixed(6)),
        storage: 'local-384d-biencoder',
      };
    })
    .filter((item) => item.vectorScore > 0.04)
    .sort((a, b) => b.vectorScore - a.vectorScore)
    .slice(0, k);
}

/**
 * Merge & deduplicate BM25 + Vector candidates via Reciprocal Rank Fusion.
 */
export function mergeDedupe(bm25 = [], vector = []) {
  const byId = new Map();
  const rrfK = 60;

  bm25.forEach((item, idx) => {
    const rrf = 1 / (rrfK + idx + 1);
    byId.set(item.id, {
      ...item,
      bm25Rank: idx + 1,
      bm25Score: item.bm25Score ?? item.score ?? 0,
      vectorScore: item.vectorScore ?? 0,
      rrfScore: rrf,
    });
  });

  vector.forEach((item, idx) => {
    const rrf = 1 / (rrfK + idx + 1);
    const existing = byId.get(item.id);
    if (existing) {
      existing.vectorRank = idx + 1;
      existing.vectorScore = item.vectorScore ?? item.score ?? existing.vectorScore;
      existing.rrfScore += rrf;
      existing.storage = item.storage || existing.storage;
    } else {
      byId.set(item.id, {
        ...item,
        vectorRank: idx + 1,
        bm25Score: item.bm25Score ?? 0,
        vectorScore: item.vectorScore ?? item.score ?? 0,
        rrfScore: rrf,
      });
    }
  });

  return Array.from(byId.values());
}

/**
 * Cross-encoder style reranker combining exact title/skill match, bilingual overlap, and RRF.
 */
export async function crossEncoderRerank(query, merged = []) {
  const { terms } = expandBilingualQuery(query);
  const termSet = new Set(terms);

  return merged
    .map((item) => {
      const titleTokens = new Set(tokenize(item.title));
      const skillTokens = item.skills.map((s) => s.toLowerCase());

      let titleHits = 0;
      let bodyHits = 0;
      for (const term of termSet) {
        if (titleTokens.has(term)) titleHits += 1;
        if (item.termFreq?.has(term)) bodyHits += 1;
      }

      const matchedSkills = item.skills.filter((skill) => {
        const lower = skill.toLowerCase();
        return terms.some((t) => lower.includes(t) || t.includes(lower));
      });

      const titleMatchRatio = termSet.size > 0 ? titleHits / termSet.size : 0;
      const bodyMatchRatio = termSet.size > 0 ? bodyHits / termSet.size : 0;
      const skillBoost = Math.min(0.35, matchedSkills.length * 0.12);
      const vectorPart = Number(item.vectorScore || 0) * 0.4;
      const rrfPart = Number(item.rrfScore || 0) * 12;

      const finalScore = Number(
        (rrfPart + titleMatchRatio * 0.45 + bodyMatchRatio * 0.25 + skillBoost + vectorPart).toFixed(4)
      );

      // Clean top-3 skills for "Why This Matched"
      const topSkills = matchedSkills.length > 0
        ? matchedSkills.slice(0, 3)
        : skillTokens.slice(0, 3).map((_, i) => item.skills[i]).filter(Boolean);

      return {
        ...item,
        rerankScore: finalScore,
        score: finalScore,
        matchedSkills: topSkills,
      };
    })
    .sort((a, b) => b.rerankScore - a.rerankScore);
}

function softmaxProbabilities(scores = []) {
  if (scores.length === 0) return [];
  const maxS = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - maxS));
  const sum = exps.reduce((acc, v) => acc + v, 0) || 1;
  return exps.map((e) => Number((e / sum).toFixed(4)));
}

/**
 * Step 2 (RAG Paper): Hybrid / BM25 / Vector retrieval returning Top-K=5.
 */
export async function retrieve(query, { mode = 'hybrid', topK = TOP_K_DEFAULT, corpus = dynamicCorpus } = {}) {
  const started = performance.now();
  const normalizedInfo = expandBilingualQuery(query);

  let candidates = [];
  if (mode === 'bm25') {
    const bm25 = await bm25Search(query, 20, corpus);
    candidates = await crossEncoderRerank(query, bm25.map((x) => ({ ...x, rrfScore: x.bm25Score * 0.02 })));
  } else if (mode === 'vector') {
    const vector = await pgvectorSearch(query, 20, corpus);
    candidates = await crossEncoderRerank(query, vector.map((x) => ({ ...x, rrfScore: x.vectorScore * 0.03 })));
  } else {
    const [bm25, vector] = await Promise.all([
      bm25Search(query, 20, corpus),
      pgvectorSearch(query, 20, corpus),
    ]);
    const merged = mergeDedupe(bm25, vector);
    candidates = await crossEncoderRerank(query, merged);
  }

  const topResults = candidates.slice(0, topK);
  const pZGivenX = softmaxProbabilities(topResults.map((r) => r.score));
  const totalLatencyMs = Number((performance.now() - started).toFixed(2));
  const vectorInfo = getVectorBackendStatus();
  const usedPgvector = topResults.some((r) => r.storage === 'pgvector');

  const passages = topResults.map((item, idx) => ({
    id: item.id,
    citationIndex: idx,
    citation: `[${idx}] ${item.title} @ ${item.company}`,
    title: item.title,
    company: item.company,
    location: item.location,
    salary: item.salary,
    skills: item.skills,
    matchedSkills: item.matchedSkills,
    text: item.text,
    tokenCount: item.tokenCount,
    source_url: item.source_url,
    posted_at: item.posted_at,
    freshnessDays: item.freshnessDays,
    freshnessWarning: item.freshnessWarning,
    score: item.score,
    bm25Score: Number((item.bm25Score || 0).toFixed(4)),
    vectorScore: Number((item.vectorScore || 0).toFixed(4)),
    similarity: Number((item.vectorScore || item.score || 0).toFixed(4)),
    p_z_given_x: pZGivenX[idx] ?? 0,
    latencyMs: totalLatencyMs,
    category: item.category,
  }));

  return {
    query,
    normalized: normalizedInfo,
    mode,
    vectorBackend: usedPgvector ? 'supabase-pgvector' : vectorInfo.vectorBackend,
    vectorNote: usedPgvector ? 'Live Supabase pgvector RPC returned results.' : vectorInfo.vectorNote,
    latencyMs: totalLatencyMs,
    passages,
  };
}

/**
 * Verify whether every non-empty line in text contains a valid citation [0]..[n-1].
 */
export function verifyCitations(text = '', passageCount = 0) {
  const lines = String(text)
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { grounded: false, lineChecks: [], citedIndices: [], faithfulnessScore: 0 };
  }

  const citedIndices = new Set();
  const lineChecks = lines.map((line) => {
    const matches = [...line.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    const validMatches = matches.filter((idx) => idx >= 0 && idx < passageCount);
    validMatches.forEach((idx) => citedIndices.add(idx));
    return {
      line,
      hasCitation: validMatches.length > 0,
      citations: validMatches,
    };
  });

  const groundedCount = lineChecks.filter((l) => l.hasCitation).length;
  const isRefusal = /not found in retrieved jobs/i.test(text);
  const grounded = isRefusal ? true : groundedCount === lineChecks.length;
  const faithfulnessScore = isRefusal
    ? 1
    : Number((groundedCount / lineChecks.length).toFixed(4));

  return {
    grounded,
    lineChecks,
    citedIndices: Array.from(citedIndices).sort((a, b) => a - b),
    faithfulnessScore,
  };
}

function isAdversarialQuery(query = '') {
  return ADVERSARIAL_PATTERNS.some((re) => re.test(query));
}

const LOCATION_OR_META_TERMS = new Set([
  'mumbai', 'delhi', 'bangalore', 'bengaluru', 'hyderabad', 'pune', 'chennai', 'india',
  'hindi', 'hinglish', 'english', 'remote', 'role', 'job', 'work',
]);

function hasRelevantOverlap(query, passages) {
  if (!passages || passages.length === 0) return false;
  const { terms } = expandBilingualQuery(query);
  if (terms.length === 0) return false;
  const top = passages[0];
  const topTokens = new Set([
    ...tokenize(top.text),
    ...top.skills.map((s) => s.toLowerCase()),
  ]);
  const overlapping = terms.filter((t) => topTokens.has(t));
  const substantiveOverlap = overlapping.filter((t) => !LOCATION_OR_META_TERMS.has(t));
  const overlapRatio = overlapping.length / terms.length;
  if (terms.length >= 3 && substantiveOverlap.length === 0) return false;
  return (overlapping.length >= 2 || (overlapping.length >= 1 && overlapRatio >= 0.34)) && top.score >= 0.18;
}

/**
 * Step 3 (RAG-inspired Prompting): Single-pass Top-5 prompt generation with [0], [1] citations.
 * Note: Uses single-pass prompting over Top-5 context, NOT Lewis et al. seq2seq marginalization.
 * Separates live LLM generation (`openai-llm`) from offline fallback (`offline-fallback-no-llm`)
 * so deterministic templates are never reported as LLM Faithfulness or LLM Latency.
 */
export async function generateAnswer(
  query,
  passages = [],
  { simulateLlmFailure = false, forceUngrounded = false } = {}
) {
  const prompt = `Query: ${query}\nPassages:\n${passages
    .map((p, i) => `[${i}] ${p.text} (Source: ${p.source_url})`)
    .join('\n')}\nAnswer using ONLY passages. Cite [0], [1] etc. If not in passages, say 'Not found in retrieved jobs'.`;

  if (isAdversarialQuery(query) || !hasRelevantOverlap(query, passages)) {
    const refusal = 'Not found in retrieved jobs.';
    const check = verifyCitations(refusal, passages.length);
    return {
      answer: refusal,
      prompt,
      model: 'guardrail-refusal',
      generationMode: 'guardrail-refusal',
      llmUsed: false,
      llmLatencyMs: null,
      fallback: false,
      costUsd: 0,
      llmFaithfulness: null,
      templateCitationCoverage: check.faithfulnessScore,
      promptContextScore: 0,
      retrieverWeights: passages.map((p) => ({
        id: p.id,
        p_z_given_x: p.p_z_given_x ?? 0,
        lexicalOverlap: 0,
      })),
      ...check,
    };
  }

  let answerText = '';
  let fallback = false;
  let llmUsed = false;
  let llmLatencyMs = null;
  let generationMode = 'offline-fallback-no-llm';
  let modelUsed = 'offline-fallback-no-llm';
  let costUsd = 0;

  const hasOpenAI = Boolean(
    config.ai.openaiApiKey &&
    !config.ai.openaiApiKey.includes('your_') &&
    !simulateLlmFailure
  );

  if (hasOpenAI) {
    const llmStarted = performance.now();
    try {
      const openai = new OpenAI({ apiKey: config.ai.openaiApiKey });
      const completion = await openai.chat.completions.create({
        model: config.ai.model || 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
        max_tokens: 320,
      });
      llmLatencyMs = Number((performance.now() - llmStarted).toFixed(2));
      answerText = completion.choices?.[0]?.message?.content?.trim() || '';
      if (answerText) {
        llmUsed = true;
        generationMode = 'openai-llm';
        modelUsed = config.ai.model || 'gpt-4o-mini';
      }
      const promptTokens = completion.usage?.prompt_tokens || 0;
      const completionTokens = completion.usage?.completion_tokens || 0;
      costUsd = Number(((promptTokens * 0.00000015) + (completionTokens * 0.0000006)).toFixed(6));
    } catch (err) {
      llmLatencyMs = Number((performance.now() - llmStarted).toFixed(2));
      await handoffQueue.add({ query, fresh: passages, reason: err.message });
      fallback = true;
    }
  } else if (simulateLlmFailure) {
    await handoffQueue.add({ query, fresh: passages, reason: 'Simulated LLM outage' });
    fallback = true;
  }

  if (!answerText) {
    if (forceUngrounded) {
      answerText = passages
        .slice(0, 2)
        .map((p) => `${p.title} at ${p.company} offers competitive engineering work.`)
        .join('\n');
    } else {
      answerText = passages
        .slice(0, 3)
        .map((p, idx) => {
          const skillsPart = p.matchedSkills?.length ? p.matchedSkills.join(', ') : p.skills.slice(0, 3).join(', ');
          const salaryPart = p.salary ? ` (${p.salary})` : '';
          return `${p.title} at ${p.company} in ${p.location}${salaryPart} matches skills: ${skillsPart} [${idx}].`;
        })
        .join('\n');
    }
  }

  // Retriever softmax weights + passage-answer lexical overlap (NOT seq2seq logprob marginalization)
  const answerTokens = new Set(tokenize(answerText));
  const retrieverWeights = passages.map((p) => {
    const pTokens = new Set(tokenize(p.text));
    const overlap = [...answerTokens].filter((t) => pTokens.has(t)).length;
    const lexicalOverlap = answerTokens.size > 0
      ? Number(Math.min(0.99, Math.max(0.05, overlap / Math.min(answerTokens.size, 18))).toFixed(4))
      : 0;
    const pZ = p.p_z_given_x ?? 0;
    return {
      id: p.id,
      p_z_given_x: pZ,
      lexicalOverlap,
      weightedContribution: Number((pZ * lexicalOverlap).toFixed(4)),
    };
  });
  const promptContextScore = Number(
    Math.min(1, retrieverWeights.reduce((acc, item) => acc + item.weightedContribution, 0)).toFixed(4)
  );

  const citationReport = verifyCitations(answerText, passages.length);
  return {
    answer: answerText,
    prompt,
    model: modelUsed,
    generationMode,
    llmUsed,
    llmLatencyMs,
    fallback,
    costUsd,
    llmFaithfulness: llmUsed ? citationReport.faithfulnessScore : null,
    templateCitationCoverage: citationReport.faithfulnessScore,
    promptContextScore,
    retrieverWeights,
    ...citationReport,
  };
}

/**
 * Full cached RAG search pipeline combining Dynamo-inspired Cache + Hybrid Retrieval + Hinted Handoff + WAL.
 */
export async function searchWithRagCache(
  query,
  { mode = 'hybrid', simulateLlmFailure = false, skipCache = false } = {}
) {
  const started = performance.now();
  const cacheKey = buildCacheKey(query, mode);

  if (!skipCache && !simulateLlmFailure) {
    const cached = await cache.get(cacheKey);
    if (cached) {
      const latencyMs = Number((performance.now() - started).toFixed(2));
      recordRequestMetric({ cacheHit: true, latencyMs, llmLatencyMs: null, costUsd: 0 });
      appendWal('SEARCH_CACHE_HIT', { cacheKey, mode });
      return {
        ...cached,
        cacheHeader: 'X-Cache: HIT',
        cacheStatus: 'HIT',
        cacheKey,
        latencyMs,
      };
    }
  }

  const retrieval = await retrieve(query, { mode, topK: TOP_K_DEFAULT });
  const generation = await generateAnswer(query, retrieval.passages, { simulateLlmFailure });
  const latencyMs = Number((performance.now() - started).toFixed(2));

  const payload = {
    query,
    normalized: retrieval.normalized,
    mode,
    vectorBackend: retrieval.vectorBackend,
    vectorNote: retrieval.vectorNote,
    results: retrieval.passages,
    answer: generation.answer,
    model: generation.model,
    generationMode: generation.generationMode,
    llmUsed: generation.llmUsed,
    llmLatencyMs: generation.llmLatencyMs,
    fallback: generation.fallback,
    grounded: generation.grounded,
    citedIndices: generation.citedIndices,
    llmFaithfulness: generation.llmFaithfulness,
    templateCitationCoverage: generation.templateCitationCoverage,
    promptGrounding: {
      strategy: 'top5-single-pass-prompting',
      note: 'Single-pass Top-5 prompt context (NOT Lewis et al. seq2seq marginalization over generator logprobs).',
      promptContextScore: generation.promptContextScore,
      retrieverWeights: generation.retrieverWeights,
    },
    retrievalLatencyMs: retrieval.latencyMs,
  };

  if (!simulateLlmFailure) {
    await cache.set(cacheKey, payload, { ttl: 600 });
  }
  recordRequestMetric({
    cacheHit: false,
    latencyMs: retrieval.latencyMs,
    llmLatencyMs: generation.llmLatencyMs,
    costUsd: generation.costUsd || 0,
  });

  return {
    ...payload,
    cacheHeader: 'X-Cache: MISS',
    cacheStatus: 'MISS',
    cacheKey,
    latencyMs,
  };
}
