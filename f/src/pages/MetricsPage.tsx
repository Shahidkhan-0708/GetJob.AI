import { useEffect, useState } from 'react'
import { RefreshCw, Play, RotateCcw, Database, ShieldAlert, Cpu } from 'lucide-react'
import { Link } from 'react-router-dom'
import { RagShell } from '@/components/RagShell'
import { Card, MonoLabel, Badge, LoadingState } from '@/components/ui'
import { getRagMetrics, runRagIngest, replayRagHandoff, type RagMetricsResponse } from '@/lib/api'

export function MetricsPage() {
  const [metrics, setMetrics] = useState<RagMetricsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [ingesting, setIngesting] = useState(false)
  const [replaying, setReplaying] = useState(false)
  const [actionNote, setActionNote] = useState('')
  const [error, setError] = useState('')

  const load = async () => {
    setError('')
    try {
      const res = await getRagMetrics()
      setMetrics(res)
    } catch (err: any) {
      setError(err.message || 'Failed to load metrics')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const handleRunMapReduce = async (simulateCrash: boolean) => {
    setIngesting(true)
    setActionNote('')
    try {
      const res = await runRagIngest({
        count: 1000,
        simulateCrashChunkIndex: simulateCrash ? 2 : null,
      })
      setActionNote(
        `MapReduce finished: ${res.totalListings} listings split into ${res.totalChunks} chunks of ${res.chunkSize}. Reassigned chunks: ${res.reassignedChunks}. Deduplicated: ${res.deduplicatedCount} (${res.latencyMs} ms).`
      )
      await load()
    } catch (err: any) {
      setError(err.message || 'MapReduce ingest failed')
    } finally {
      setIngesting(false)
    }
  }

  const handleReplayHandoff = async () => {
    setReplaying(true)
    setActionNote('')
    try {
      const res = await replayRagHandoff()
      setActionNote(`Hinted Handoff replay: ${res.replayedCount} replayed, ${res.deadLetteredCount} dead-lettered, ${res.pendingCount} pending.`)
      await load()
    } catch (err: any) {
      setError(err.message || 'Handoff replay failed')
    } finally {
      setReplaying(false)
    }
  }

  return (
    <RagShell
      title="Observability & Dynamo / MapReduce Metrics"
      subtitle="Real numbers measured from request logs, WAL file size, Dynamo SHA-256 cache, rate limiter & dead-letter queue."
    >
      <div className="space-y-6">
        {loading && <LoadingState label="Reading real metrics from logs…" />}

        {error && (
          <Card className="p-4 border-terra/40 bg-terra/10 text-terra text-sm">
            {error}
          </Card>
        )}

        {actionNote && (
          <Card className="p-4 border-sage-bright/40 bg-sage-bright/10 text-ink text-xs font-mono">
            {actionNote}
          </Card>
        )}

        {metrics && (
          <>
            {/* Exact 5 Required Metrics from PART F */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <Card className="p-5">
                <MonoLabel className="text-[10px] uppercase">Cache Hit Rate</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                  {(metrics.cacheHitRate * 100).toFixed(1)}%
                </p>
                <p className="text-xs font-mono text-ink-dim mt-1">
                  {metrics.cacheHits} HIT / {metrics.cacheMisses} MISS
                </p>
              </Card>

              <Card className="p-5">
                <MonoLabel className="text-[10px] uppercase">Rate Limit Hits</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                  {metrics.rateLimitHits}
                </p>
                <p className="text-xs font-mono text-ink-dim mt-1">
                  HTTP 429 blocks logged
                </p>
              </Card>

              <Card className="p-5">
                <MonoLabel className="text-[10px] uppercase">Dead Letter</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                  {metrics.deadLetterCount + metrics.handoffQueue.deadLetterCount}
                </p>
                <p className="text-xs font-mono text-ink-dim mt-1">
                  Handoff pending: {metrics.handoffQueue.pendingCount}
                </p>
              </Card>

              <Card className="p-5">
                <MonoLabel className="text-[10px] uppercase">WAL Size</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                  {metrics.walSizeBytes.toLocaleString()} B
                </p>
                <p className="text-xs font-mono text-ink-dim mt-1">
                  {metrics.walEntryCount} WAL records
                </p>
              </Card>

              <Card className="p-5">
                <MonoLabel className="text-[10px] uppercase">$/req (OpenAI)</MonoLabel>
                <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                  {metrics.costPerReqUsd != null ? `$${metrics.costPerReqUsd.toFixed(6)}` : 'N/A (0 LLM)'}
                </p>
                <p className="text-xs font-mono text-ink-dim mt-1">
                  {metrics.llmCallCount} LLM calls · {metrics.totalRequests} total reqs
                </p>
              </Card>
            </div>

            <Card className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
              <div>
                <span className="font-semibold text-ink">Vector Storage: {metrics.vectorBackend}</span>
                <span className="text-ink-dim ml-2">— {metrics.vectorNote}</span>
              </div>
              <div className="flex items-center gap-3">
                <span>Retrieval p95: <strong>{metrics.retrievalP95Ms.toFixed(2)} ms</strong></span>
                <span>LLM E2E p95: <strong>{metrics.llmP95Ms != null ? `${metrics.llmP95Ms.toFixed(0)} ms` : 'N/A (offline)'}</strong></span>
                <Link to="/dynamo-demo" className="underline text-ink">Dynamo Demo →</Link>
                <Link to="/mapreduce-demo" className="underline text-ink">MapReduce Demo →</Link>
              </div>
            </Card>

            {/* Action Bar: MapReduce 1000-listing ingest + Hinted Handoff replay */}
            <Card className="p-5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-ink-dim" />
                  <h2 className="font-display text-lg text-ink">MapReduce Coordinator &amp; Dynamo Hinted Handoff</h2>
                </div>
                <p className="text-xs text-ink-dim">
                  Splits 1000 listings into chunks of 100; worker crash reassigns failed chunk to worker2 and writes WAL.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRunMapReduce(false)}
                  disabled={ingesting}
                  className="press px-3.5 py-2 rounded-full bg-ink text-paper text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run MapReduce (1000)
                </button>
                <button
                  type="button"
                  onClick={() => handleRunMapReduce(true)}
                  disabled={ingesting}
                  className="press px-3.5 py-2 rounded-full border border-amber/40 bg-amber/10 text-amber-ink text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Simulate Worker Crash
                </button>
                <button
                  type="button"
                  onClick={handleReplayHandoff}
                  disabled={replaying}
                  className="press px-3.5 py-2 rounded-full border border-ink/15 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Replay Handoff ({metrics.handoffQueue.pendingCount})
                </button>
                <button
                  type="button"
                  onClick={load}
                  className="press p-2 rounded-full border border-ink/15 text-ink-dim hover:text-ink"
                  aria-label="Refresh metrics"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </Card>

            {metrics.mapReduceLastRun && (
              <Card className="p-5 space-y-2">
                <MonoLabel className="text-[10px] uppercase">Latest MapReduce Coordinator State</MonoLabel>
                <div className="flex flex-wrap gap-3 text-xs font-mono">
                  <Badge tone="neutral">Listings: {metrics.mapReduceLastRun.totalListings}</Badge>
                  <Badge tone="neutral">Chunk Size: {metrics.mapReduceLastRun.chunkSize}</Badge>
                  <Badge tone="blue">Chunks: {metrics.mapReduceLastRun.completedChunks}/{metrics.mapReduceLastRun.totalChunks}</Badge>
                  <Badge tone={metrics.mapReduceLastRun.reassignedChunks > 0 ? 'amber' : 'sage'}>
                    Reassigned: {metrics.mapReduceLastRun.reassignedChunks}
                  </Badge>
                  <Badge tone="sage">Deduplicated: {metrics.mapReduceLastRun.deduplicatedCount}</Badge>
                  <Badge tone="neutral">Duration: {metrics.mapReduceLastRun.latencyMs} ms</Badge>
                </div>
              </Card>
            )}

            {/* Recent WAL Entries */}
            <Card className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-ink-dim" />
                <h2 className="font-display text-lg text-ink">Write-Ahead Log (WAL Tail)</h2>
              </div>
              {metrics.recentWal.length === 0 ? (
                <p className="text-xs text-ink-dim">No WAL records yet.</p>
              ) : (
                <div className="space-y-1.5 font-mono text-xs max-h-80 overflow-y-auto">
                  {metrics.recentWal.map((entry, i) => (
                    <div key={i} className="p-2.5 rounded-[10px] bg-ink/4 border border-ink/5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">{entry.eventType || 'WAL'}</Badge>
                        <span className="text-ink-dim truncate max-w-xl">
                          {JSON.stringify(entry.payload || {})}
                        </span>
                      </div>
                      <span className="text-ink-dim text-[11px]">
                        {entry.ts ? new Date(entry.ts).toLocaleTimeString() : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </>
        )}
      </div>
    </RagShell>
  )
}

export default MetricsPage
