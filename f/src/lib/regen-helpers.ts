export interface RegenDraftLike {
  id: string
  title: string
  company: string
  location?: string | null
  url?: string | null
  match_score?: number | string | null
  status: string
  locked?: boolean
  created_at?: string
  payload?: {
    match_score?: number | string | null
    matchScore?: number | string | null
    [key: string]: unknown
  } | null
}

/**
 * Extracts a real numeric match score (0-100) from a draft or its payload.
 * Returns null if no real score exists — never fabricates a fallback score.
 */
export function extractMatchScore(draft: RegenDraftLike | null | undefined): number | null {
  if (!draft) return null
  const raw = draft.match_score ?? draft.payload?.match_score ?? draft.payload?.matchScore
  if (raw === null || raw === undefined || raw === '') return null
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(num) || num < 0 || num > 100) return null
  return Number(num.toFixed(2))
}

/**
 * Formats a real match score for UI display, or returns "No score" when absent.
 */
export function formatMatchScore(draft: RegenDraftLike | null | undefined): string {
  const score = extractMatchScore(draft)
  if (score === null) return 'No score'
  return `${Math.round(score)}%`
}

/**
 * Validates a human rejection reason before calling POST /api/regen/reject/:id.
 */
export function validateRejectReason(reason: unknown): {
  valid: boolean
  trimmed: string
  error?: string
} {
  const trimmed = typeof reason === 'string' ? reason.trim() : ''
  if (!trimmed) {
    return {
      valid: false,
      trimmed: '',
      error: 'Please enter a rejection reason before rejecting this draft.',
    }
  }
  return { valid: true, trimmed }
}

/**
 * Removes a processed draft from the pending list after human approve/reject.
 */
export function removeDraftById<T extends { id: string }>(drafts: readonly T[], id: string): T[] {
  return drafts.filter(item => item.id !== id)
}
