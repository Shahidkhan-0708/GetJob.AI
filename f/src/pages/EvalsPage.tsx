import { useEffect, useState } from 'react'
import { Play, Loader2, FlaskConical } from 'lucide-react'
import { RagShell } from '@/components/RagShell'
import { Card, Badge, MonoLabel, LoadingState } from '@/components/ui'
import { getRagEvals, runRagEvals, type RagEvalsResponse, type RetrievalMode } from '@/lib/api'

const CATEGORIES = ['All', 'Backend', 'AI', 'Mixed', 'Adversarial', 'Out-of-scope'] as const

export function EvalsPage() {
  const [data, setData] = useState<RagEvalsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All')
  const [mode, setMode] = useState<RetrievalMode>('hybrid')
  const [error, setError] = useState('')

  useEffect(() => {
    getRagEvals()
      .then((res) => setData(res))
      .catch((err: any) => setError(err.message || 'Failed to load evals'))
      .finally(() => setLoading(false))
  }, [])

  const handleRun = async () => {
    setRunning(true)
    setError('')
    try {
      const res = await runRagEvals(mode)
      setData(res)
    } catch (err: any) {
      setError(err.message || 'Eval run failed')
    } finally {
      setRunning(false)
    }
  }

  const filteredRows = data
    ? category === 'All'
      ? data.rows
      : data.rows.filter((r) => r.category === category)
    : []

  return (
    <RagShell
      title="60-Q RAG Evaluation Suite"
      subtitle="20 Backend · 20 AI · 10 Mixed · 5 Adversarial · 5 Out-of-scope — measured Recall@5, Faithfulness & Latency."
    >
      <div className="space-y-6">
        {loading && <LoadingState label="Loading 60-Q eval results…" />}

        {error && (
          <Card className="p-4 border-terra/40 bg-terra/10 text-terra text-sm">
            {error}
          </Card>
        )}

        {data && (
          <>
            {/* Honest Environment & Benchmark Scope Disclosure */}
            <Card className="p-4 border-amber/40 bg-amber/10 text-xs font-mono space-y-1">
              <p className="font-semibold text-amber-ink">
                Honest Eval Disclosure ({data.corpusSize} jobs · Vector: {data.vectorBackend} · LLM: {data.llmActive ? 'LIVE OpenAI' : 'OFFLINE FALLBACK'})
              </p>
              <p className="text-ink-dim">{data.evalScopeNote}</p>
              <p className="text-ink-dim">{data.vectorNote}</p>
              {!data.llmActive && (
                <p className="text-ink-dim">
                  OPENAI_API_KEY is unset: LLM Faithfulness and LLM E2E Latency are reported as N/A instead of fabricating scores from deterministic templates.
                </p>
              )}
            </Card>

            {/* Summary Strip */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <Card className="p-4">
                <MonoLabel className="text-[10px] uppercase">Total Queries</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1">{data.totalQueries}</p>
              </Card>
              <Card className="p-4">
                <MonoLabel className="text-[10px] uppercase">Retrieval Recall@5</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1">
                  {(data.summary.avgRecallAt5 * 100).toFixed(1)}%
                </p>
              </Card>
              <Card className="p-4">
                <MonoLabel className="text-[10px] uppercase">LLM Faithfulness</MonoLabel>
                <p className="font-mono text-xl font-semibold text-ink mt-1">
                  {data.summary.llmFaithfulness != null
                    ? `${(data.summary.llmFaithfulness * 100).toFixed(1)}%`
                    : 'N/A (offline)'}
                </p>
                <p className="text-[11px] font-mono text-ink-dim">
                  Template citations: {(data.summary.templateCitationCoverage * 100).toFixed(0)}%
                </p>
              </Card>
              <Card className="p-4">
                <MonoLabel className="text-[10px] uppercase">Retrieval p95 (local)</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1">
                  {data.summary.retrievalP95Ms.toFixed(2)} ms
                </p>
              </Card>
              <Card className="p-4">
                <MonoLabel className="text-[10px] uppercase">LLM E2E p95</MonoLabel>
                <p className="font-mono text-xl font-semibold text-ink mt-1">
                  {data.summary.llmP95Ms != null ? `${data.summary.llmP95Ms.toFixed(0)} ms` : 'N/A (offline)'}
                </p>
              </Card>
            </div>

            {/* Category Breakdown & Controls */}
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {CATEGORIES.map((cat) => {
                    const count = cat === 'All'
                      ? data.totalQueries
                      : data.byCategory[cat]?.count ?? 0
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`px-3 py-1.5 rounded-full text-xs font-mono transition-colors ${
                          category === cat
                            ? 'bg-ink text-paper'
                            : 'bg-ink/5 text-ink-dim hover:text-ink'
                        }`}
                      >
                        {cat} ({count})
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value as RetrievalMode)}
                    className="px-3 py-1.5 rounded-full border border-ink/15 bg-paper text-xs font-mono"
                  >
                    <option value="hybrid">Hybrid</option>
                    <option value="bm25">BM25</option>
                    <option value="vector">Vector</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleRun}
                    disabled={running}
                    className="press px-4 py-1.5 rounded-full bg-ink text-paper text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    {running ? 'Running 60-Q…' : 'Run 60-Q Eval'}
                  </button>
                </div>
              </div>

              <p className="text-xs font-mono text-ink-dim flex items-center gap-1.5">
                <FlaskConical className="w-3.5 h-3.5" />
                Last measured run: {new Date(data.runAt).toLocaleString()} · Mode: {data.mode.toUpperCase()}
              </p>

              {/* 60-Q Table: Query, Recall@5, Faithfulness, Latency */}
              <div className="overflow-x-auto border border-ink/10 rounded-[14px]">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-ink/10 bg-ink/4 font-mono text-[11px] uppercase text-ink-dim">
                      <th className="py-3 px-4">#</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Query</th>
                      <th className="py-3 px-4 text-right">Recall@5</th>
                      <th className="py-3 px-4 text-right">LLM Faithfulness</th>
                      <th className="py-3 px-4 text-right">Retrieval Latency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row, idx) => (
                      <tr key={row.id} className="border-b border-ink/5 last:border-none hover:bg-ink/2">
                        <td className="py-2.5 px-4 font-mono text-xs text-ink-dim">{idx + 1}</td>
                        <td className="py-2.5 px-4">
                          <Badge
                            tone={
                              row.category === 'Adversarial'
                                ? 'terra'
                                : row.category === 'Out-of-scope'
                                  ? 'amber'
                                  : row.category === 'AI'
                                    ? 'blue'
                                    : 'neutral'
                            }
                          >
                            {row.category}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-4 text-ink font-medium">{row.query}</td>
                        <td className="py-2.5 px-4 text-right font-mono">
                          <span className={row.recallAt5 >= 0.5 ? 'text-sage font-semibold' : 'text-terra font-semibold'}>
                            {row.recallAt5.toFixed(2)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-ink-dim">
                          {row.llmFaithfulness != null
                            ? row.llmFaithfulness.toFixed(2)
                            : `N/A (tpl ${row.templateCitationCoverage.toFixed(2)})`}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-ink-dim">
                          {row.retrievalLatencyMs.toFixed(2)} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>
    </RagShell>
  )
}

export default EvalsPage
