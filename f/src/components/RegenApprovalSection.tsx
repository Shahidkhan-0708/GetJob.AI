import React, { useCallback, useEffect, useState } from 'react'
import { Check, ExternalLink, RefreshCw, ShieldCheck, X } from 'lucide-react'
import {
  approveRegenDraft,
  getRegenPending,
  rejectRegenDraft,
  type RegenPendingDraft,
} from '@/lib/api'
import {
  extractMatchScore,
  formatMatchScore,
  removeDraftById,
  validateRejectReason,
} from '@/lib/regen-helpers'
import { Card, MonoLabel, SectionTitle } from '@/components/ui'

export const RegenApprovalSection: React.FC = () => {
  const [drafts, setDrafts] = useState<RegenPendingDraft[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [actionMessage, setActionMessage] = useState<string | null>(null)

  const loadPending = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await getRegenPending()
      setDrafts(rows)
    } catch (err) {
      setError((err as Error).message || 'Failed to load pending Regen drafts.')
      setDrafts([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPending()
  }, [loadPending])

  const handleApprove = async (id: string) => {
    setBusyId(id)
    setError(null)
    setActionMessage(null)
    try {
      const res = await approveRegenDraft(id)
      setDrafts(prev => removeDraftById(prev, id))
      setActionMessage(`Approved and locked "${res.draft.title}" at ${res.draft.company}.`)
    } catch (err) {
      setError((err as Error).message || 'Failed to approve draft.')
    } finally {
      setBusyId(null)
    }
  }

  const handleRejectSubmit = async (id: string) => {
    const check = validateRejectReason(rejectReason)
    if (!check.valid) {
      setError(check.error || 'Rejection reason is required.')
      return
    }

    setBusyId(id)
    setError(null)
    setActionMessage(null)
    try {
      const res = await rejectRegenDraft(id, { reason: check.trimmed })
      setDrafts(prev => removeDraftById(prev, id))
      setRejectingId(null)
      setRejectReason('')
      setActionMessage(`Rejected and locked "${res.draft.title}" (${res.reason}).`)
    } catch (err) {
      setError((err as Error).message || 'Failed to reject draft.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <SectionTitle>Regen Approval Queue</SectionTitle>
            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-mono bg-sage/15 text-ink">
              <ShieldCheck className="w-3.5 h-3.5" />
              Approve Mode ON
            </span>
          </div>
          <MonoLabel className="mt-1">
            {drafts.length} pending_approval {drafts.length === 1 ? 'draft' : 'drafts'} · human review required
          </MonoLabel>
        </div>

        <button
          type="button"
          onClick={() => void loadPending()}
          disabled={loading}
          className="press raised-sm rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-ink-dim bg-paper inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="recessed-sm rounded-[14px] px-4 py-3 mb-4 text-[13px] text-terra-ink">
          {error}
        </div>
      )}

      {actionMessage && (
        <div className="recessed-sm rounded-[14px] px-4 py-3 mb-4 text-[13px] text-ink">
          {actionMessage}
        </div>
      )}

      {loading ? (
        <p className="text-[13.5px] text-ink-dim py-4">Loading pending drafts from Postgres…</p>
      ) : drafts.length === 0 ? (
        <div className="recessed-sm rounded-[16px] p-5 text-[13.5px] text-ink-dim">
          No drafts in <span className="font-mono text-ink">pending_approval</span>. Incoming Regen webhooks will appear here for human approval.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {drafts.map(draft => {
            const score = extractMatchScore(draft)
            const scoreLabel = formatMatchScore(draft)
            const isBusy = busyId === draft.id
            const isRejecting = rejectingId === draft.id

            return (
              <div
                key={draft.id}
                className="recessed-sm rounded-[16px] p-4 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-[16px] text-ink truncate">{draft.title}</h3>
                      <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-paper text-ink-dim">
                        {draft.company}
                      </span>
                      <span
                        className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-paper text-ink"
                        data-testid="match-score"
                      >
                        Match: {score !== null ? scoreLabel : 'No score'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-[12px] text-ink-dim">
                      {draft.location && <span>{draft.location}</span>}
                      <span className="font-mono text-[11px]">{draft.status}</span>
                      {draft.url && (
                        <a
                          href={draft.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-ink underline underline-offset-2"
                        >
                          Listing <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleApprove(draft.id)}
                      disabled={isBusy}
                      className="press raised-sm rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold bg-ink text-paper inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingId(isRejecting ? null : draft.id)
                        setRejectReason('')
                        setError(null)
                      }}
                      disabled={isBusy}
                      className="press raised-sm rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold bg-paper text-terra-ink inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>

                {isRejecting && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/5">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={e => setRejectReason(e.target.value)}
                      placeholder="Enter rejection reason (required)…"
                      className="flex-1 min-w-[220px] rounded-full bg-paper px-3.5 py-1.5 text-[13px] text-ink outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRejectSubmit(draft.id)}
                      disabled={isBusy}
                      className="press raised-sm rounded-full px-3.5 py-1.5 text-[12px] font-semibold bg-terra-ink text-paper disabled:opacity-50"
                    >
                      Confirm Reject
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
