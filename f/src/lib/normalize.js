// Boundary normalization for API payloads.
//
// The backend can return partial/malformed shapes (older deploy, degraded
// service client, cached bundle against a newer API). Components must never
// crash on `stats.config.integrations.supabase`-style nested access, so every
// payload is merged with complete defaults here before it reaches the UI.
// Framework-free plain JS so the node test suite can verify it directly.

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const str = (v, fallback = '—') => (typeof v === 'string' && v ? v : fallback)
const bool = (v) => v === true

function numberRecord(v) {
  if (!isRecord(v)) return {}
  const out = {}
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'number' && Number.isFinite(val)) out[k] = val
  }
  return out
}

export const INTEGRATION_KEYS = ['supabase', 'smtp', 'gmail', 'openai', 'airtable', 'apify']

export function normalizeIntegrations(v) {
  const src = isRecord(v) ? v : {}
  const out = {}
  for (const key of INTEGRATION_KEYS) out[key] = bool(src[key])
  return out
}

export function normalizeStats(v) {
  const s = isRecord(v) ? v : {}
  const outreach = isRecord(s.outreach) ? s.outreach : {}
  const delivery = isRecord(outreach.delivery) ? outreach.delivery : {}
  const config = isRecord(s.config) ? s.config : {}
  return {
    contacts: num(s.contacts),
    campaigns: num(s.campaigns),
    outreach: {
      total: num(outreach.total),
      sent: num(outreach.sent),
      sentTotal: num(outreach.sentTotal, num(outreach.sent)),
      sentToday: num(outreach.sentToday),
      replied: num(outreach.replied),
      ready: num(outreach.ready),
      byStatus: numberRecord(outreach.byStatus),
      delivery: {
        sent: num(delivery.sent),
        delivered: num(delivery.delivered),
        bounced: num(delivery.bounced),
        failed: num(delivery.failed),
        pending: num(delivery.pending),
        deliveryRate: num(delivery.deliveryRate),
        bounceRate: num(delivery.bounceRate),
        replyRate: num(delivery.replyRate),
      },
    },
    reviewQueue: num(s.reviewQueue),
    importJobs: numberRecord(s.importJobs),
    config: {
      dailySendLimit: num(config.dailySendLimit, 50),
      followup1Days: num(config.followup1Days, 3),
      followup2Days: num(config.followup2Days, 7),
      sendDelayMs: num(config.sendDelayMs, 2000),
      smtpConcurrency: num(config.smtpConcurrency, 1),
      smtpHost: str(config.smtpHost),
      senderEmail: str(config.senderEmail),
      senderName: str(config.senderName),
      aiModel: str(config.aiModel),
      baseUrl: str(config.baseUrl),
      integrations: normalizeIntegrations(config.integrations),
    },
  }
}

const HEALTH_STATUSES = new Set(['connected', 'configured', 'not_configured', 'error'])

export function normalizeHealth(v) {
  const src = isRecord(v) ? v : {}
  const out = {}
  for (const key of INTEGRATION_KEYS) {
    const entry = isRecord(src[key]) ? src[key] : null
    out[key] = entry && HEALTH_STATUSES.has(entry.status)
      ? { status: entry.status, detail: str(entry.detail, '') }
      : { status: 'not_configured', detail: 'Health check unavailable' }
  }
  // Preserve any extra services the backend adds, if well-formed.
  for (const [key, entry] of Object.entries(src)) {
    if (!(key in out) && isRecord(entry) && HEALTH_STATUSES.has(entry.status)) {
      out[key] = { status: entry.status, detail: str(entry.detail, '') }
    }
  }
  return out
}

/** Health for one service; undefined int/health degrades, never throws. */
export function serviceHealthState(key, integrations, health) {
  const h = isRecord(health) ? health[key] : null
  if (isRecord(h) && HEALTH_STATUSES.has(h.status)) {
    return { status: h.status, detail: str(h.detail, '') }
  }
  const configured = isRecord(integrations) && integrations[key] === true
  return configured
    ? { status: 'configured', detail: 'credentials present — health check not run' }
    : { status: 'not_configured', detail: 'not configured' }
}

/** List endpoints: anything that is not an array of records becomes []. */
export function normalizeRows(v) {
  if (!Array.isArray(v)) return []
  return v.filter(isRecord)
}

export function normalizeBulkProgress(v) {
  return numberRecord(v)
}

export function normalizeJobStats(v) {
  const s = isRecord(v) ? v : {}
  return {
    totalJobs: num(s.totalJobs),
    byStatus: numberRecord(s.byStatus),
    totalApplications: num(s.totalApplications),
    interviews: num(s.interviews),
    offers: num(s.offers),
    recruiterOutreach: num(s.recruiterOutreach),
    repliesReceived: num(s.repliesReceived),
    recentCompanyReplies: normalizeRows(s.recentCompanyReplies),
  }
}

const ROLES = new Set(['owner', 'admin', 'college_operator'])
const MODULES = new Set(['outreach', 'job_search'])

/** A profile is only trusted when role/modules/workspace are all valid. */
export function normalizeProfile(v) {
  if (!isRecord(v)) return null
  if (!ROLES.has(v.role)) return null
  if (!Array.isArray(v.enabled_modules)) return null
  const modules = v.enabled_modules.filter((m) => MODULES.has(m))
  const workspace = MODULES.has(v.active_workspace) ? v.active_workspace : modules[0] || 'outreach'
  return { role: v.role, enabled_modules: modules, active_workspace: workspace }
}
