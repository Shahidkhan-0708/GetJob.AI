import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, AlertCircle, AlertTriangle, Loader2, Sparkles } from 'lucide-react'
import { Card, Badge, MonoLabel } from '@/components/ui'
import {
  getRagJobs,
  generateRagOutreachDraft,
  type RagOutreachDraftResponse,
  type RagPassage,
} from '@/lib/api'

export function RagOutreachPanel() {
  const [searchParams] = useSearchParams()
  const initialJobId = searchParams.get('jobId') || ''

  const [jobs, setJobs] = useState<Array<RagPassage & { description: string }>>([])
  const [selectedJobId, setSelectedJobId] = useState(initialJobId)
  const [candidateName, setCandidateName] = useState('Shahid Khan')
  const [skillsText, setSkillsText] = useState('Node.js, TypeScript, PostgreSQL, RAG')
  const [simulateLlmFailure, setSimulateLlmFailure] = useState(false)
  const [forceUngrounded, setForceUngrounded] = useState(false)
  const [result, setResult] = useState<RagOutreachDraftResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getRagJobs()
      .then((res) => {
        setJobs(res.jobs || [])
        if (!initialJobId && res.jobs?.length > 0) {
          setSelectedJobId(res.jobs[0].id)
        }
      })
      .catch(() => {})
  }, [initialJobId])

  const handleGenerate = async (overrides?: { simulateLlmFailure?: boolean; forceUngrounded?: boolean }) => {
    setLoading(true)
    setError('')
    const simFail = overrides?.simulateLlmFailure ?? simulateLlmFailure
    const ungrounded = overrides?.forceUngrounded ?? forceUngrounded
    try {
      const res = await generateRagOutreachDraft({
        jobId: selectedJobId || undefined,
        candidateName,
        candidateSkills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
        simulateLlmFailure: simFail,
        forceUngrounded: ungrounded,
      })
      setResult(res)
    } catch (err: any) {
      setError(err.message || 'Failed to generate grounded outreach')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (selectedJobId) {
      handleGenerate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJobId])

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-ink" />
            <h2 className="font-display text-xl text-ink">RAG-Grounded Outreach Verification</h2>
          </div>
          <p className="text-xs text-ink-dim mt-1">
            Every line is verified for [0], [1] citations. LLM outages trigger Dynamo Hinted Handoff and a Fallback badge.
          </p>
        </div>

        {result && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Grounded badge: green if all lines have citation, red if not */}
            {result.grounded ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold bg-emerald-600 text-white">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Grounded (All lines cited)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold bg-red-600 text-white">
                <AlertCircle className="w-3.5 h-3.5" />
                Ungrounded (Missing citation)
              </span>
            )}

            {/* Fallback badge if LLM failed */}
            {result.fallback && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold bg-amber text-ink border border-amber-ink/30">
                <AlertTriangle className="w-3.5 h-3.5" />
                Fallback (LLM failed · Hinted Handoff queued)
              </span>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <MonoLabel className="text-[10px] mb-1">Target Job</MonoLabel>
          <select
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            className="w-full px-3 py-2 rounded-[10px] border border-ink/15 bg-paper text-xs text-ink"
          >
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title} @ {j.company}
              </option>
            ))}
          </select>
        </div>
        <div>
          <MonoLabel className="text-[10px] mb-1">Candidate</MonoLabel>
          <input
            value={candidateName}
            onChange={(e) => setCandidateName(e.target.value)}
            className="w-full px-3 py-2 rounded-[10px] border border-ink/15 bg-paper text-xs text-ink"
          />
        </div>
        <div>
          <MonoLabel className="text-[10px] mb-1">Candidate Skills</MonoLabel>
          <input
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
            className="w-full px-3 py-2 rounded-[10px] border border-ink/15 bg-paper text-xs text-ink"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={simulateLlmFailure}
            onChange={(e) => setSimulateLlmFailure(e.target.checked)}
          />
          <span>Simulate LLM Failure (triggers Fallback + Hinted Handoff)</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={forceUngrounded}
            onChange={(e) => setForceUngrounded(e.target.checked)}
          />
          <span>Test Uncited Draft (triggers Red Grounded badge)</span>
        </label>

        <button
          type="button"
          onClick={() => handleGenerate()}
          disabled={loading}
          className="ml-auto px-4 py-2 rounded-full bg-ink text-paper text-xs font-semibold inline-flex items-center gap-1.5"
        >
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Generate &amp; Verify Citations
        </button>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      {result && (
        <div className="space-y-3">
          <div className="space-y-2">
            {result.lineChecks.map((lc, i) => (
              <div
                key={i}
                className={`p-3 rounded-[10px] border text-sm flex items-start justify-between gap-3 ${
                  lc.hasCitation
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : 'border-red-500/40 bg-red-500/10'
                }`}
              >
                <span className="text-ink">{lc.line}</span>
                <Badge tone={lc.hasCitation ? 'sage' : 'terra'}>
                  {lc.hasCitation ? `Cited ${lc.citations.map((c) => `[${c}]`).join(', ')}` : 'No citation'}
                </Badge>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink-dim pt-2 border-t border-ink/10">
            <span>
              {result.llmFaithfulness != null
                ? `LLM Faithfulness: ${(result.llmFaithfulness * 100).toFixed(0)}%`
                : `LLM Faithfulness: N/A (offline) · Template Citation Coverage: ${(result.templateCitationCoverage * 100).toFixed(0)}%`} · Mode: {result.generationMode}
            </span>
            <span>
              Hinted Handoff Pending: {result.handoffQueue.pendingCount} · Latency: {result.latencyMs.toFixed(2)} ms
            </span>
          </div>
        </div>
      )}
    </Card>
  )
}
