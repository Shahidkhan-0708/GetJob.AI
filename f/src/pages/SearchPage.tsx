import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search, Loader2, ExternalLink, Clock, Sparkles, Database } from 'lucide-react'
import { RagShell } from '@/components/RagShell'
import { Card, Badge, MonoLabel } from '@/components/ui'
import { ragSearch, type RagSearchResponse, type RetrievalMode } from '@/lib/api'

const SAMPLE_QUERIES = [
  'Node.js TypeScript PostgreSQL backend',
  'RAG BM25 pgvector LLM engineer',
  'mujhe bangalore mein nodejs backend naukri chahiye',
  'ghar se kaam react ai intern',
  'बेंगलुरु में बैकएंड पाइथन नौकरी',
]

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialQuery = searchParams.get('q') || 'Node.js TypeScript PostgreSQL backend'
  const initialMode = (searchParams.get('mode') as RetrievalMode) || 'hybrid'

  const [query, setQuery] = useState(initialQuery)
  const [mode, setMode] = useState<RetrievalMode>(['bm25', 'vector', 'hybrid'].includes(initialMode) ? initialMode : 'hybrid')
  const [data, setData] = useState<RagSearchResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const executeSearch = async (targetQuery: string, targetMode: RetrievalMode) => {
    if (!targetQuery.trim()) return
    setLoading(true)
    setError('')
    try {
      const res = await ragSearch(targetQuery.trim(), targetMode)
      setData(res)
    } catch (err: any) {
      setError(err.message || 'Search failed')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    executeSearch(initialQuery, mode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setSearchParams({ q: query, mode })
    executeSearch(query, mode)
  }

  const handleModeChange = (nextMode: RetrievalMode) => {
    setMode(nextMode)
    setSearchParams({ q: query, mode: nextMode })
    executeSearch(query, nextMode)
  }

  return (
    <RagShell
      title="Job Search — Hybrid RAG Retrieval"
      subtitle="Top-K=5 retrieval with BM25 / Vector / Hybrid toggle, bilingual Hindi/Hinglish normalization, citations, score & latency."
    >
      <div className="space-y-6">
        {/* Search Controls */}
        <Card className="p-5 space-y-4">
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-ink-dim absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search English, Hindi, or Hinglish (e.g. mujhe bangalore mein backend naukri chahiye)…"
                className="w-full pl-10 pr-4 py-2.5 rounded-[12px] border border-ink/15 bg-paper text-sm text-ink focus:outline-none focus:border-ink"
              />
            </div>

            {/* Toggle: BM25 / Vector / Hybrid */}
            <div className="inline-flex p-1 rounded-[12px] bg-ink/5 border border-ink/10 shrink-0" role="group" aria-label="Retrieval mode">
              {(['bm25', 'vector', 'hybrid'] as RetrievalMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleModeChange(m)}
                  className={`px-3 py-1.5 rounded-[9px] text-xs font-mono font-semibold uppercase transition-colors ${
                    mode === m ? 'bg-ink text-paper' : 'text-ink-dim hover:text-ink'
                  }`}
                >
                  {m === 'bm25' ? 'BM25' : m === 'vector' ? 'Vector' : 'Hybrid'}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="press px-5 py-2.5 rounded-[12px] bg-ink text-paper text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Search
            </button>
          </form>

          {/* Sample Queries (English + Hindi/Hinglish) */}
          <div className="flex flex-wrap items-center gap-2">
            <MonoLabel className="text-[10px]">Try:</MonoLabel>
            {SAMPLE_QUERIES.map((sq) => (
              <button
                key={sq}
                type="button"
                onClick={() => {
                  setQuery(sq)
                  setSearchParams({ q: sq, mode })
                  executeSearch(sq, mode)
                }}
                className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-ink/5 hover:bg-ink/10 text-ink-dim hover:text-ink transition-colors"
              >
                {sq}
              </button>
            ))}
          </div>
        </Card>

        {error && (
          <Card className="p-4 border-terra/40 bg-terra/10 text-terra text-sm">
            {error}
          </Card>
        )}

        {data && (
          <>
            {/* Telemetry + Grounded RAG-Sequence Answer */}
            <Card className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={data.cacheStatus === 'HIT' ? 'sage' : 'blue'}>
                    {data.cacheHeader}
                  </Badge>
                  <Badge tone="neutral">Mode: {data.mode.toUpperCase()}</Badge>
                  <Badge tone={data.vectorBackend === 'supabase-pgvector' ? 'sage' : 'amber'}>
                    Vector: {data.vectorBackend}
                  </Badge>
                  <Badge tone={data.grounded ? 'sage' : 'terra'}>
                    {data.grounded ? 'Cited Output' : 'Uncited'}
                  </Badge>
                  {!data.llmUsed && (
                    <Badge tone="amber">LLM Offline (Template Fallback)</Badge>
                  )}
                  {data.normalized.isHindiOrHinglish && (
                    <Badge tone="amber">
                      <Sparkles className="w-3 h-3 mr-1 inline" />
                      {data.normalized.language} expanded: {data.normalized.terms.slice(0, 5).join(', ')}
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-xs text-ink-dim flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  Retrieval {data.retrievalLatencyMs.toFixed(2)} ms · LLM {data.llmLatencyMs != null ? `${data.llmLatencyMs.toFixed(0)} ms` : 'N/A (offline)'}
                </span>
              </div>

              <div className="p-3.5 rounded-[12px] bg-ink/4 border border-ink/10 space-y-1.5">
                <MonoLabel className="text-[10px] uppercase">
                  Top-5 Prompt Context ({data.model}) · Context Score={data.promptGrounding.promptContextScore}
                </MonoLabel>
                <p className="text-[11px] font-mono text-ink-dim">
                  {data.promptGrounding.note} · {data.vectorNote}
                </p>
                <pre className="whitespace-pre-wrap font-body text-sm text-ink leading-relaxed">
                  {data.answer}
                </pre>
              </div>
            </Card>

            {/* Job Results with Citation + Score + Latency below every job */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl text-ink">
                  Top-{data.results.length} Retrieved Jobs
                </h2>
                <MonoLabel className="text-xs">SHA-256 Key: {data.cacheKey.slice(0, 12)}…</MonoLabel>
              </div>

              {data.results.map((job) => (
                <Card key={job.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs px-2 py-0.5 rounded bg-ink text-paper">
                          [{job.citationIndex}]
                        </span>
                        <Link
                          to={`/jobs/${job.id}?q=${encodeURIComponent(data.query)}`}
                          className="font-display text-lg text-ink hover:underline"
                        >
                          {job.title}
                        </Link>
                      </div>
                      <p className="text-xs text-ink-dim mt-1">
                        {job.company} · {job.location} {job.salary ? `· ${job.salary}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {job.freshnessWarning && (
                        <Badge tone="amber">Freshness warning ({job.freshnessDays}d old)</Badge>
                      )}
                      <Link
                        to={`/jobs/${job.id}?q=${encodeURIComponent(data.query)}`}
                        className="px-3 py-1.5 rounded-full text-xs font-semibold border border-ink/15 hover:bg-ink/5"
                      >
                        Job Detail →
                      </Link>
                    </div>
                  </div>

                  <p className="text-sm text-ink-dim leading-relaxed">{job.text}</p>

                  {/* Required per PART F: Har job ke neeche Citation + Score + Latency */}
                  <div className="pt-3 border-t border-ink/10 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                    <div className="flex items-center gap-2 text-ink-dim truncate max-w-full">
                      <Database className="w-3.5 h-3.5 shrink-0" />
                      <span>Citation: [{job.citationIndex}]</span>
                      <a
                        href={job.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline text-ink truncate inline-flex items-center gap-1"
                      >
                        {job.source_url}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className="px-2.5 py-1 rounded-full bg-sage-bright/15 text-ink">
                        Score: <strong>{job.score.toFixed(4)}</strong> (P(z|x)={job.p_z_given_x})
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-blue/10 text-ink">
                        Latency: <strong>{job.latencyMs.toFixed(2)} ms</strong>
                      </span>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    </RagShell>
  )
}

export default SearchPage
