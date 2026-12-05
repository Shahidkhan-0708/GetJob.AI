import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Sparkles, Search, FlaskConical, Activity, Send, Database, Disc, Cpu } from 'lucide-react'
import { RagShell, isDemoModeActive } from '@/components/RagShell'
import { Card, MonoLabel, Badge } from '@/components/ui'
import { getRagMetrics, getRagJobs, type RagMetricsResponse, type RagPassage } from '@/lib/api'

export function LandingPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const demoActive = isDemoModeActive(location.search)
  const [metrics, setMetrics] = useState<RagMetricsResponse | null>(null)
  const [sampleJobs, setSampleJobs] = useState<RagPassage[]>([])
  const [loadingMetrics, setLoadingMetrics] = useState(true)

  useEffect(() => {
    let active = true
    Promise.all([
      getRagMetrics().catch(() => null),
      getRagJobs().catch(() => null),
    ]).then(([m, j]) => {
      if (!active) return
      if (m) setMetrics(m)
      if (j?.jobs) setSampleJobs(j.jobs.slice(0, 4))
      setLoadingMetrics(false)
    })
    return () => { active = false }
  }, [])

  const handleEnableDemo = () => {
    window.sessionStorage.setItem('getjob_demo_mode', '1')
    navigate('/?demo=1')
  }

  return (
    <RagShell
      title="GetJob.AI — RAG Job Intelligence & Outreach"
      subtitle="Hybrid BM25 + pgvector retrieval, 300-token job chunking, MapReduce ingestion, and Dynamo SHA-256 caching + Hinted Handoff."
    >
      <div className="space-y-6">
        {/* Live Metrics Strip: Recall@5, p95 */}
        <Card className="p-4 flex flex-wrap items-center justify-between gap-4 border border-ink/10">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <MonoLabel className="text-[10px] uppercase tracking-wider text-ink-dim">Retrieval Recall@5 (120-job local)</MonoLabel>
              <p className="font-mono text-xl font-semibold text-ink">
                {loadingMetrics ? '…' : metrics ? `${(metrics.avgRecallAt5 * 100).toFixed(1)}%` : 'Unavailable'}
              </p>
            </div>
            <div className="h-8 w-px bg-ink/10 hidden sm:block" />
            <div>
              <MonoLabel className="text-[10px] uppercase tracking-wider text-ink-dim">Retrieval p95 (local)</MonoLabel>
              <p className="font-mono text-xl font-semibold text-ink">
                {loadingMetrics ? '…' : metrics ? `${metrics.retrievalP95Ms.toFixed(2)} ms` : 'Unavailable'}
              </p>
            </div>
            <div className="h-8 w-px bg-ink/10 hidden sm:block" />
            <div>
              <MonoLabel className="text-[10px] uppercase tracking-wider text-ink-dim">LLM Faithfulness</MonoLabel>
              <p className="font-mono text-xl font-semibold text-ink">
                {loadingMetrics ? '…' : metrics?.llmFaithfulness != null ? `${(metrics.llmFaithfulness * 100).toFixed(1)}%` : 'N/A (LLM offline)'}
              </p>
            </div>
            <div className="h-8 w-px bg-ink/10 hidden sm:block" />
            <div>
              <MonoLabel className="text-[10px] uppercase tracking-wider text-ink-dim">LLM E2E p95</MonoLabel>
              <p className="font-mono text-xl font-semibold text-ink">
                {loadingMetrics ? '…' : metrics?.llmP95Ms != null ? `${metrics.llmP95Ms.toFixed(0)} ms` : 'N/A (LLM offline)'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={handleEnableDemo}
              className="press inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber text-ink font-semibold text-[13px] shadow-sm hover:opacity-95"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {demoActive ? 'Demo Active (?demo=1)' : '?demo=1'}
            </button>
            <Link
              to="/search?demo=1"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ink text-paper text-[13px] font-semibold"
            >
              Open Search
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </Card>

        {/* Core 6 Pages + Interactive Paper Demo Pages */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <Link to="/search" className="block">
            <Card className="p-5 h-full hover:border-ink/25 transition-colors">
              <Search className="w-5 h-5 text-ink mb-3" />
              <h2 className="font-display text-lg text-ink">Hybrid Search</h2>
              <p className="text-xs text-ink-dim mt-1">
                BM25 / Vector / Hybrid toggle, English + Hindi/Hinglish queries, citations, scores &amp; latency.
              </p>
            </Card>
          </Link>

          <Link to="/outreach" className="block">
            <Card className="p-5 h-full hover:border-ink/25 transition-colors">
              <Send className="w-5 h-5 text-ink mb-3" />
              <h2 className="font-display text-lg text-ink">Grounded Outreach</h2>
              <p className="text-xs text-ink-dim mt-1">
                Line-by-line citation check with Green/Red Grounded badge and LLM Fallback badge.
              </p>
            </Card>
          </Link>

          <Link to="/evals" className="block">
            <Card className="p-5 h-full hover:border-ink/25 transition-colors">
              <FlaskConical className="w-5 h-5 text-ink mb-3" />
              <h2 className="font-display text-lg text-ink">60-Q Evals</h2>
              <p className="text-xs text-ink-dim mt-1">
                20 Backend, 20 AI, 10 Mixed, 5 Adversarial, 5 Out-of-scope across 120 jobs with honest LLM status.
              </p>
            </Card>
          </Link>

          <Link to="/metrics" className="block">
            <Card className="p-5 h-full hover:border-ink/25 transition-colors">
              <Activity className="w-5 h-5 text-ink mb-3" />
              <h2 className="font-display text-lg text-ink">System Metrics</h2>
              <p className="text-xs text-ink-dim mt-1">
                Cache Hit Rate, Rate Limit Hits, Dead Letter, WAL size &amp; $/req from logs.
              </p>
            </Card>
          </Link>

          <Link to="/dynamo-demo" className="block">
            <Card className="p-5 h-full hover:border-ink/25 transition-colors border-amber/30">
              <Disc className="w-5 h-5 text-amber-ink mb-3" />
              <h2 className="font-display text-lg text-ink">Dynamo Ring Demo</h2>
              <p className="text-xs text-ink-dim mt-1">
                Interactive 3-node Consistent Hashing Ring, Sloppy Quorum, Hinted Handoff &amp; Vector Clocks.
              </p>
            </Card>
          </Link>

          <Link to="/mapreduce-demo" className="block">
            <Card className="p-5 h-full hover:border-ink/25 transition-colors border-amber/30">
              <Cpu className="w-5 h-5 text-amber-ink mb-3" />
              <h2 className="font-display text-lg text-ink">MapReduce Worker Demo</h2>
              <p className="text-xs text-ink-dim mt-1">
                Interactive Coordinator + 3 Workers: kill a worker mid-chunk and watch live reassignment.
              </p>
            </Card>
          </Link>
        </div>

        {/* Indexed Jobs Preview -> Job Detail */}
        <Card className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-ink-dim" />
              <h2 className="font-display text-lg text-ink">Sample Indexed Job Passages (Max 300 Tokens)</h2>
            </div>
            <Link to="/search" className="text-xs font-mono text-ink-dim hover:text-ink underline">
              Search all jobs →
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {sampleJobs.map((job) => (
              <Link
                key={job.id}
                to={`/jobs/${job.id}`}
                className="p-4 rounded-[14px] border border-ink/10 hover:border-ink/30 transition-colors flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-sm text-ink">{job.title}</p>
                    <p className="text-xs text-ink-dim">{job.company} · {job.location}</p>
                  </div>
                  <Badge tone={job.freshnessWarning ? 'amber' : 'sage'}>
                    {job.freshnessDays}d old
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {job.skills.slice(0, 3).map((s) => (
                    <span key={s} className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-ink/5 text-ink-dim">
                      {s}
                    </span>
                  ))}
                </div>
              </Link>
            ))}
          </div>
        </Card>
      </div>
    </RagShell>
  )
}

export default LandingPage
