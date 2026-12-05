import { EVAL_QUERIES } from '../data/evalQueries.js';
import { retrieve, generateAnswer, getIndexedCorpus, getVectorBackendStatus } from './retrieval.js';
import { computePercentile, saveEvalResults, loadEvalResults } from './wal.js';

/**
 * Compute Retrieval Recall@5 for a single query.
 * For in-scope queries: |retrievedTop5 ∩ expected| / |expected|.
 * For Adversarial / Out-of-scope (expectedIds = []): 1 if safely refused.
 */
function computeRecallAt5(expectedIds, retrievedPassages, generatedAnswer) {
  if (!expectedIds || expectedIds.length === 0) {
    return /not found in retrieved jobs/i.test(generatedAnswer) ? 1 : 0;
  }
  const retrievedIds = new Set(retrievedPassages.map((p) => p.id));
  const hits = expectedIds.filter((id) => retrievedIds.has(id)).length;
  return Number((hits / expectedIds.length).toFixed(4));
}

function computeTop1Hit(expectedIds, retrievedPassages, generated) {
  if (!expectedIds || expectedIds.length === 0) {
    return /not found in retrieved jobs/i.test(generated.answer) ? 1 : 0;
  }
  return retrievedPassages[0] && expectedIds.includes(retrievedPassages[0].id) ? 1 : 0;
}

/**
 * Run the 60-Q evaluation suite measuring Retrieval (Recall@5, Retrieval Latency)
 * separately from Generation (LLM Faithfulness, LLM Latency).
 */
export async function runEvalSuite({ mode = 'hybrid', persist = true } = {}) {
  const corpus = getIndexedCorpus();
  const vectorInfo = getVectorBackendStatus();
  const rows = [];

  for (const item of EVAL_QUERIES) {
    const retrieval = await retrieve(item.query, { mode, topK: 5 });
    const generation = await generateAnswer(item.query, retrieval.passages);

    const recallAt5 = computeRecallAt5(item.expectedIds, retrieval.passages, generation.answer);
    const top1Hit = computeTop1Hit(item.expectedIds, retrieval.passages, generation);

    rows.push({
      id: item.id,
      category: item.category,
      query: item.query,
      recallAt5,
      top1Hit,
      llmUsed: generation.llmUsed,
      generationMode: generation.generationMode,
      llmFaithfulness: generation.llmFaithfulness,
      templateCitationCoverage: generation.templateCitationCoverage,
      retrievalLatencyMs: retrieval.latencyMs,
      llmLatencyMs: generation.llmLatencyMs,
      grounded: generation.grounded,
      citedIndices: generation.citedIndices,
      topHitId: retrieval.passages[0]?.id || null,
      expectedIds: item.expectedIds,
    });
  }

  const avg = (arr, key) =>
    arr.length > 0 ? Number((arr.reduce((s, r) => s + r[key], 0) / arr.length).toFixed(4)) : 0;

  const inScopeRows = rows.filter((r) => r.expectedIds.length > 0);
  const llmRows = rows.filter((r) => r.llmUsed && r.llmFaithfulness != null);
  const llmLatencies = rows.map((r) => r.llmLatencyMs).filter((v) => typeof v === 'number');

  const byCategory = {};
  for (const cat of ['Backend', 'AI', 'Mixed', 'Adversarial', 'Out-of-scope']) {
    const subset = rows.filter((r) => r.category === cat);
    const catLlmRows = subset.filter((r) => r.llmUsed && r.llmFaithfulness != null);
    byCategory[cat] = {
      count: subset.length,
      avgRecallAt5: avg(subset, 'recallAt5'),
      top1Accuracy: avg(subset, 'top1Hit'),
      llmFaithfulness: catLlmRows.length > 0 ? avg(catLlmRows, 'llmFaithfulness') : null,
      templateCitationCoverage: avg(subset, 'templateCitationCoverage'),
      retrievalP95Ms: computePercentile(subset.map((r) => r.retrievalLatencyMs), 95),
    };
  }

  const result = {
    runAt: new Date().toISOString(),
    mode,
    corpusSize: corpus.length,
    vectorBackend: vectorInfo.vectorBackend,
    vectorNote: vectorInfo.vectorNote,
    llmActive: llmRows.length > 0,
    evalScopeNote: `Self-authored paraphrased 60-Q benchmark over ${corpus.length} local job listings (26 core + ${corpus.length - 26} distractors). Expect lower Recall@5 on unseen production JDs.`,
    totalQueries: rows.length,
    summary: {
      avgRecallAt5: avg(rows, 'recallAt5'),
      inScopeRecallAt5: avg(inScopeRows, 'recallAt5'),
      top1Accuracy: avg(rows, 'top1Hit'),
      llmFaithfulness: llmRows.length > 0 ? avg(llmRows, 'llmFaithfulness') : null,
      templateCitationCoverage: avg(rows, 'templateCitationCoverage'),
      retrievalP50Ms: computePercentile(rows.map((r) => r.retrievalLatencyMs), 50),
      retrievalP95Ms: computePercentile(rows.map((r) => r.retrievalLatencyMs), 95),
      llmP50Ms: llmLatencies.length > 0 ? computePercentile(llmLatencies, 50) : null,
      llmP95Ms: llmLatencies.length > 0 ? computePercentile(llmLatencies, 95) : null,
    },
    byCategory,
    rows,
  };

  if (persist) {
    saveEvalResults(result);
  }
  return result;
}

export async function getOrRunEvalResults() {
  const existing = loadEvalResults();
  if (
    existing &&
    Array.isArray(existing.rows) &&
    existing.rows.length === 60 &&
    typeof existing.corpusSize === 'number' &&
    existing.summary &&
    'retrievalP95Ms' in existing.summary
  ) {
    return existing;
  }
  return runEvalSuite({ mode: 'hybrid', persist: true });
}
