// Pure state helpers for bounded async UI.
//
// Kept framework-free (plain JS) so the node test suite can import and
// verify the timeout / terminal-state logic without a frontend test runner.
// The TypeScript surface is declared in async-state.d.ts.

export const PROFILE_FETCH_TIMEOUT_MS = 8000
export const API_REQUEST_TIMEOUT_MS = 20000
export const MAX_AUTO_RETRIES = 8

/**
 * Reject if `promise` does not settle within `timeoutMs`.
 * The underlying operation may keep running; callers must ignore late
 * results (the profile context does this with a request sequence number).
 */
export function withTimeout(promise, timeoutMs, message) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs)
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer))
}

/**
 * fetch() with a hard deadline. Aborts the request on timeout so a hung
 * backend cannot leave the UI in a loading state forever.
 */
export async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = API_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: init.signal ?? controller.signal })
  } catch (err) {
    if (controller.signal.aborted && !init.signal?.aborted) {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Decide what a module-gated section should render.
 * 'error' and 'denied' are terminal states: the section must show an
 * actionable panel instead of loading skeletons or redirecting into
 * another guarded route (which loops back to the same guard).
 */
export function profileGateState({ loading, profile, error, module: mod }) {
  if (loading) return 'loading'
  if (!profile) return 'error'
  if (error && !profile) return 'error'
  if (profile.role === 'owner') return 'allowed'
  const modules = Array.isArray(profile.enabled_modules) ? profile.enabled_modules : []
  return modules.includes(mod) ? 'allowed' : 'denied'
}

const PLACEHOLDER_NAMES = new Set(['', '—', '-', 'there', 'null', 'undefined'])

/** "Good afternoon, Shahid" when a real name exists, else "Good afternoon". */
export function greetingText(hour, name) {
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const clean = typeof name === 'string' ? name.trim() : ''
  if (PLACEHOLDER_NAMES.has(clean.toLowerCase())) return greeting
  return `${greeting}, ${clean}`
}

/** Header summary line; never presents placeholder zeros as real counts. */
export function summaryText({ degraded, loading, activeCampaigns, institutions, queued }) {
  if (degraded) return 'Live counts unavailable — backend unreachable.'
  if (loading) return 'Loading live counts…'
  return `${activeCampaigns} campaigns active · ${institutions} institutions in flight · ${queued} drafts awaiting review`
}

/** Daily send-cap display; stable unavailable placeholder instead of 0/0 → 0/50 flips. */
export function quotaDisplay({ degraded, loading, sent, cap }) {
  if (degraded || loading || cap == null) {
    return { sentLabel: '—', capLabel: '—', pct: 0, unavailable: true }
  }
  const pct = cap > 0 ? Math.min(100, Math.round((sent / cap) * 100)) : 0
  return { sentLabel: String(sent), capLabel: String(cap), pct, unavailable: false }
}

/** Approve & send must not be actionable with an empty queue or a dead backend. */
export function approveSendState({ count, degraded, loading }) {
  if (degraded) return { disabled: true, reason: 'Backend unreachable — sending is unavailable.' }
  if (loading) return { disabled: true, reason: 'Still loading the review queue.' }
  if (!count) return { disabled: true, reason: 'Nothing awaiting review.' }
  return { disabled: false, reason: '' }
}

export function retryExhausted(retryCount, maxRetries = MAX_AUTO_RETRIES) {
  return retryCount >= maxRetries
}
