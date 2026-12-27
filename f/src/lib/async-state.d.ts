export const PROFILE_FETCH_TIMEOUT_MS: number
export const API_REQUEST_TIMEOUT_MS: number
export const MAX_AUTO_RETRIES: number

export function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number, message: string): Promise<T>

export function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit,
  timeoutMs?: number
): Promise<Response>

export type ProfileGateState = 'loading' | 'error' | 'allowed' | 'denied'

export function profileGateState(args: {
  loading: boolean
  profile: { role: string; enabled_modules?: string[] } | null
  error: string | null
  module: string
}): ProfileGateState

export function greetingText(hour: number, name: string | null | undefined): string

export function summaryText(args: {
  degraded: boolean
  loading: boolean
  activeCampaigns: number
  institutions: number
  queued: number
}): string

export function quotaDisplay(args: {
  degraded: boolean
  loading: boolean
  sent: number
  cap: number | null | undefined
}): { sentLabel: string; capLabel: string; pct: number; unavailable: boolean }

export function approveSendState(args: {
  count: number
  degraded: boolean
  loading: boolean
}): { disabled: boolean; reason: string }

export function retryExhausted(retryCount: number, maxRetries?: number): boolean
