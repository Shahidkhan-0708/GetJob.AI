import { runEvalSuite } from './lib/eval.js';

const mode = process.argv[2] || 'hybrid';

async function main() {
  console.log(`Running 60-Q RAG Evaluation Suite (mode=${mode})...`);
  const result = await runEvalSuite({ mode, persist: true });

  console.log('\n=== ENVIRONMENT & HONEST SCOPE ===');
  console.log(`Corpus Size      : ${result.corpusSize} jobs`);
  console.log(`Vector Backend   : ${result.vectorBackend} — ${result.vectorNote}`);
  console.log(`LLM Generation   : ${result.llmActive ? 'LIVE OpenAI' : 'OFFLINE FALLBACK (OPENAI_API_KEY unset)'}`);
  console.log(`Benchmark Scope  : ${result.evalScopeNote}`);

  console.log('\n=== SUMMARY (MEASURED) ===');
  console.log(`Total Queries    : ${result.totalQueries}`);
  console.log(`Retrieval Recall@5 : ${result.summary.avgRecallAt5} (In-scope: ${result.summary.inScopeRecallAt5})`);
  console.log(`Top-1 Accuracy     : ${result.summary.top1Accuracy}`);
  console.log(
    `LLM Faithfulness   : ${result.summary.llmFaithfulness !== null ? result.summary.llmFaithfulness : `N/A (LLM offline — deterministic template citation coverage=${result.summary.templateCitationCoverage})`}`
  );
  console.log(`Retrieval p50 / p95: ${result.summary.retrievalP50Ms} ms / ${result.summary.retrievalP95Ms} ms (local retrieval only)`);
  console.log(
    `LLM E2E p50 / p95  : ${result.summary.llmP95Ms !== null ? `${result.summary.llmP50Ms} ms / ${result.summary.llmP95Ms} ms` : 'N/A (LLM offline — add OPENAI_API_KEY for real ~800ms+ E2E latency)'}`
  );

  console.log('\n=== BY CATEGORY ===');
  for (const [cat, stats] of Object.entries(result.byCategory)) {
    console.log(
      `${cat.padEnd(14)} n=${String(stats.count).padStart(2)}  Recall@5=${stats.avgRecallAt5.toFixed(4)}  Top1=${stats.top1Accuracy.toFixed(4)}  RetrP95=${stats.retrievalP95Ms}ms`
    );
  }
}

main().catch((err) => {
  console.error('Eval failed:', err);
  process.exit(1);
});
