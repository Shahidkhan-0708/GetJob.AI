import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, AlertTriangle, CheckCircle2, ExternalLink, Sparkles } from 'lucide-react'
import { RagShell } from '@/components/RagShell'
import { Card, Badge, MonoLabel, LoadingState } from '@/components/ui'
import { getRagJobDetail, type RagJobDetailResponse } from '@/lib/api'

export function JobDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  const q = searchParams.get('q') || undefined

  const [detail, setDetail] = useState<RagJobDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!id) return
    setLoading(true)
    setError('')
    getRagJobDetail(id, q)
      .then((res) => setDetail(res))
      .catch((err: any) => setError(err.message || 'Failed to load job detail'))
      .finally(() => setLoading(false))
  }, [id, q])

  return (
    <RagShell
      title={detail ? detail.job.title : 'Job Detail'}
      subtitle={detail ? `${detail.job.company} · ${detail.job.location}` : 'Why This Matched & JD Freshness Check'}
    >
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/search" className="inline-flex items-center gap-1.5 text-sm text-ink-dim hover:text-ink">
            <ArrowLeft className="w-4 h-4" />
            Back to Search
          </Link>
          {detail && (
            <span className="font-mono text-xs text-ink-dim">Detail Latency: {detail.latencyMs.toFixed(2)} ms</span>
          )}
        </div>

        {loading && <LoadingState label="Analyzing job match & freshness…" />}

        {error && (
          <Card className="p-5 border-terra/40 bg-terra/10 text-terra text-sm">
            {error}
          </Card>
        )}

        {detail && (
          <>
            {/* Freshness warning if JD > 30 days old */}
            {detail.whyMatched.freshnessWarning ? (
              <Card className="p-4 border-amber/40 bg-amber/10 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-ink shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-sm text-amber-ink">
                    Freshness Warning: JD is {detail.whyMatched.freshnessDays} days old (&gt; 30 days)
                  </p>
                  <p className="text-xs text-ink-dim mt-0.5">
                    Posted on {new Date(detail.job.posted_at).toLocaleDateString()}. Verify the role is still accepting applicants before applying.
                  </p>
                </div>
              </Card>
            ) : (
              <Card className="p-4 border-sage-bright/40 bg-sage-bright/10 flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 text-sage shrink-0" />
                <p className="text-sm text-ink">
                  Fresh Posting: <strong>{detail.whyMatched.freshnessDays} days old</strong> (within 30-day freshness window)
                </p>
              </Card>
            )}

            {/* Why This Matched: Top 3 skills, Similarity, Freshness */}
            <Card className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-ink" />
                  <h2 className="font-display text-xl text-ink">Why This Matched</h2>
                </div>
                <MonoLabel className="text-xs">Query: {detail.whyMatched.queryUsed}</MonoLabel>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-[14px] bg-ink/4 border border-ink/10">
                  <MonoLabel className="text-[10px] uppercase">Top 3 Skills</MonoLabel>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {detail.whyMatched.topSkills.slice(0, 3).map((skill) => (
                      <Badge key={skill} tone="blue">{skill}</Badge>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-[14px] bg-ink/4 border border-ink/10">
                  <MonoLabel className="text-[10px] uppercase">Similarity</MonoLabel>
                  <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                    {(detail.whyMatched.similarity * 100).toFixed(1)}%
                  </p>
                  <p className="font-mono text-[11px] text-ink-dim">
                    Hybrid score: {detail.whyMatched.hybridScore.toFixed(4)}
                  </p>
                </div>

                <div className="p-4 rounded-[14px] bg-ink/4 border border-ink/10">
                  <MonoLabel className="text-[10px] uppercase">JD Age</MonoLabel>
                  <p className="font-mono text-2xl font-semibold text-ink mt-1.5">
                    {detail.whyMatched.freshnessDays} days
                  </p>
                  <p className="font-mono text-[11px] text-ink-dim">
                    {detail.whyMatched.freshnessWarning ? 'Exceeds 30-day threshold' : 'Active (< 30 days)'}
                  </p>
                </div>
              </div>
            </Card>

            {/* Job Passage & Metadata */}
            <Card className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg text-ink">Indexed Job Passage (Chunk ≤ 300 tokens)</h3>
                  <p className="text-xs text-ink-dim font-mono mt-0.5">
                    Token count: {detail.job.tokenCount} · Salary: {detail.job.salary || 'Not specified'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/outreach?jobId=${encodeURIComponent(detail.job.id)}`}
                    className="px-3.5 py-2 rounded-full bg-ink text-paper text-xs font-semibold"
                  >
                    Draft Grounded Outreach
                  </Link>
                  <a
                    href={detail.job.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3.5 py-2 rounded-full border border-ink/15 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Source URL
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              <p className="text-sm text-ink leading-relaxed">{detail.job.description}</p>

              <div className="flex flex-wrap gap-1.5 pt-2">
                {detail.job.skills.map((skill) => (
                  <span key={skill} className="px-2.5 py-1 rounded-full text-xs font-mono bg-ink/5 text-ink-dim">
                    {skill}
                  </span>
                ))}
              </div>
            </Card>
          </>
        )}
      </div>
    </RagShell>
  )
}

export default JobDetailPage
