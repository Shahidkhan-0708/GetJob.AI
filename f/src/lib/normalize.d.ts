import type { DashboardStats, IntegrationHealth, JobStats } from './api'

export const INTEGRATION_KEYS: string[]
export function normalizeIntegrations(v: unknown): DashboardStats['config']['integrations']
export function normalizeStats(v: unknown): DashboardStats
export function normalizeHealth(v: unknown): Record<string, IntegrationHealth>
export function serviceHealthState(
  key: string,
  integrations: Record<string, boolean> | null | undefined,
  health: Record<string, IntegrationHealth> | null | undefined
): IntegrationHealth
export function normalizeRows<T>(v: T[] | null | undefined): T[]
export function normalizeBulkProgress(v: unknown): Record<string, number>
export function normalizeJobStats(v: unknown): JobStats
export function normalizeProfile(v: unknown): {
  role: 'owner' | 'admin' | 'college_operator'
  enabled_modules: Array<'outreach' | 'job_search'>
  active_workspace: 'outreach' | 'job_search'
} | null
