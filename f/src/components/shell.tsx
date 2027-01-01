import React, { useState, useEffect } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Gauge,
  Workflow,
  FileUp,
  Users,
  SearchCheck,
  WandSparkles,
  ClipboardCheck,
  Send,
  Inbox,
  Megaphone,
  GraduationCap,
  Briefcase,
  FileText,
  UserSearch,
  MessageSquare,
  CalendarCheck,
  BarChart3,
  RefreshCw,
  Database,
  LogOut,
  Settings,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useApp } from '@/lib/AppContext'
import { useAuth } from '@/lib/AuthContext'
import {
  greetingText,
  summaryText,
  quotaDisplay,
  approveSendState,
  retryExhausted,
  MAX_AUTO_RETRIES,
} from '@/lib/async-state.js'
import { useUserProfile, type ModuleName, type WorkspaceName } from '@/lib/UserProfileContext'
import { useCountUp, Pressable, RiseIn } from '@/components/motion'
import { StatusDot, MonoLabel } from '@/components/ui'

const MOUNTAIN_IMG = 'https://images.unsplash.com/photo-1765199873767-5359d2447b33?auto=format&w=900&q=80&fit=crop'

// --- Navigation definitions per module ---
const OUTREACH_NAV: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: Gauge, module: 'outreach' },
  { to: '/pipeline', label: 'Pipeline', icon: Workflow, module: 'outreach' },
  { to: '/import', label: 'Import', icon: FileUp, module: 'outreach' },
  { to: '/people', label: 'People', icon: Users, module: 'outreach' },
  { to: '/research', label: 'Research', icon: SearchCheck, module: 'outreach' },
  { to: '/personalization', label: 'Personalization', icon: WandSparkles, module: 'outreach' },
  { to: '/review', label: 'Review', icon: ClipboardCheck, badge: 'queue', module: 'outreach' },
  { to: '/outreach', label: 'Outreach', icon: Send, module: 'outreach' },
  { to: '/replies', label: 'Replies', icon: Inbox, badge: 'replies', module: 'outreach' },
  { to: '/campaigns', label: 'Campaigns', icon: Megaphone, module: 'outreach' },
  { to: '/alumni', label: 'Alumni', icon: GraduationCap, module: 'outreach' },
]

const JOB_SEARCH_NAV: NavItem[] = [
  { to: '/jobs/dashboard', label: 'Dashboard', icon: BarChart3, module: 'job_search' },
  { to: '/jobs/vault', label: 'Knowledge Vault', icon: Database, module: 'job_search' },
  { to: '/jobs/discovery', label: 'Job Discovery', icon: Briefcase, module: 'job_search' },
  { to: '/jobs/research', label: 'Job Research', icon: SearchCheck, module: 'job_search' },
  { to: '/jobs/resume', label: 'Resume Match', icon: FileText, module: 'job_search' },
  { to: '/jobs/personalization', label: 'Personalization', icon: WandSparkles, module: 'job_search' },
  { to: '/jobs/applications', label: 'Applications', icon: ClipboardCheck, module: 'job_search' },
  { to: '/jobs/recruiter', label: 'Recruiter Outreach', icon: UserSearch, module: 'job_search' },
  { to: '/jobs/follow-ups', label: 'Follow-ups', icon: MessageSquare, module: 'job_search' },
  { to: '/jobs/tracking', label: 'Job Tracking', icon: CalendarCheck, module: 'job_search' },
]

type NavItem = { to: string; label: string; icon: React.FC<any>; module: ModuleName; badge?: string }

function getNavForWorkspace(workspace: WorkspaceName, enabledModules: ModuleName[]): NavItem[] {
  // Never show a module the confirmed profile did not enable. With no
  // confirmed profile (loading or permissions unavailable) the nav is
  // empty rather than silently assuming outreach access.
  if (enabledModules.length === 0) return []
  if (workspace === 'job_search' && enabledModules.includes('job_search')) {
    return JOB_SEARCH_NAV
  }
  if (enabledModules.includes('outreach')) return OUTREACH_NAV
  return JOB_SEARCH_NAV
}

/** Account identity, settings link and sign-out — visible in every shell state. */
function AccountArea({ variant }: { variant: 'sidebar' | 'header' }) {
  const { user, signOut } = useAuth()
  const { profile } = useUserProfile()
  const navigate = useNavigate()
  const [signingOut, setSigningOut] = useState(false)

  const displayName =
    (user?.user_metadata?.name as string | undefined)?.trim() ||
    (user?.user_metadata?.full_name as string | undefined)?.trim() ||
    ''
  const email = user?.email || ''
  const identity = displayName || email || 'Signed in'

  const handleSignOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      await signOut()
    } finally {
      navigate('/login', { replace: true })
    }
  }

  if (variant === 'header') {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden sm:block max-w-[220px] truncate font-mono text-[11px] text-ink-dim" title={email}>
          {identity}
        </span>
        <NavLink
          to="/settings"
          className="press raised-sm w-12 h-12 rounded-[16px] flex items-center justify-center text-ink-dim"
          aria-label="Account and settings"
          title="Account and settings"
        >
          <Settings className="h-4 w-4" />
        </NavLink>
        <Pressable
          onClick={handleSignOut}
          disabled={signingOut}
          className="press raised-sm h-12 rounded-[16px] px-4 flex items-center gap-2 text-[13px] font-semibold text-ink-dim disabled:opacity-50"
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut className="h-4 w-4" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </Pressable>
      </div>
    )
  }

  return (
    <div className="rounded-[18px] p-4 bg-[rgba(10,16,22,.42)] border border-white/12 backdrop-blur-[2px]">
      <p className="text-[13px] font-semibold text-white truncate" title={identity}>{identity}</p>
      {displayName && email && (
        <p className="font-mono text-[10px] text-white/55 truncate mt-0.5" title={email}>{email}</p>
      )}
      <p className="font-mono text-[10px] text-white/45 mt-1">
        {profile ? `${String(profile.role || '').replace('_', ' ')} · ${(profile.enabled_modules ?? []).join(' + ') || 'no modules'}` : 'permissions unavailable'}
      </p>
      <div className="mt-3 flex gap-2">
        <NavLink
          to="/settings"
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-semibold text-white/85 bg-white/10 hover:bg-white/15 transition-colors"
        >
          <Settings className="h-3.5 w-3.5" /> Settings
        </NavLink>
        <button
          onClick={handleSignOut}
          disabled={signingOut}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-semibold text-[#14202a] bg-white hover:bg-white/90 transition-colors disabled:opacity-50"
        >
          <LogOut className="h-3.5 w-3.5" /> {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </div>
  )
}

function WorkspaceSwitcher() {
  const { profile, switchWorkspace } = useUserProfile()
  const navigate = useNavigate()
  const [switching, setSwitching] = useState(false)

  if (!profile || (profile.enabled_modules ?? []).length <= 1) return null

  const handleSwitch = async (ws: WorkspaceName) => {
    if (ws === profile.active_workspace || switching) return
    setSwitching(true)
    try {
      await switchWorkspace(ws)
      // Navigate to the default page of the new workspace
      navigate(ws === 'job_search' ? '/jobs/dashboard' : '/dashboard')
    } catch {
      // error is set in context
    } finally {
      setSwitching(false)
    }
  }

  return (
    <div className="mt-5 flex gap-1.5 p-1 rounded-[14px] bg-[rgba(20,28,34,.5)] border border-white/15">
      {(profile.enabled_modules ?? []).includes('outreach') && (
        <button
          onClick={() => handleSwitch('outreach')}
          disabled={switching}
          className={cn(
            'flex-1 py-2 px-3 rounded-[11px] text-[12px] font-semibold transition-all',
            profile.active_workspace === 'outreach'
              ? 'bg-white/15 text-white shadow-sm'
              : 'text-white/50 hover:text-white/70 hover:bg-white/5'
          )}
        >
          Outreach
        </button>
      )}
      {(profile.enabled_modules ?? []).includes('job_search') && (
        <button
          onClick={() => handleSwitch('job_search')}
          disabled={switching}
          className={cn(
            'flex-1 py-2 px-3 rounded-[11px] text-[12px] font-semibold transition-all',
            profile.active_workspace === 'job_search'
              ? 'bg-white/15 text-white shadow-sm'
              : 'text-white/50 hover:text-white/70 hover:bg-white/5'
          )}
        >
          Job Search
        </button>
      )}
    </div>
  )
}

function ConsoleRail() {
  const { stats, reviewQueue, replies, bulkApproveAndSend, degradedMode, loading } = useApp()
  const { profile, loading: profileLoading } = useUserProfile()
  const reviewCount = reviewQueue.length || stats?.reviewQueue || 0
  const replyCount = replies.length || 0
  const quota = quotaDisplay({
    degraded: degradedMode,
    loading: loading && !stats,
    sent: stats?.outreach?.sentToday ?? 0,
    cap: stats?.config?.dailySendLimit,
  })
  const approve = approveSendState({ count: reviewCount, degraded: degradedMode, loading })

  const activeWorkspace = profile?.active_workspace || 'outreach'
  const enabledModules = profile?.enabled_modules || []
  const NAV = getNavForWorkspace(activeWorkspace, enabledModules)
  const workspaceLabel = !profile
    ? profileLoading ? 'Loading workspace' : 'Permissions unavailable'
    : activeWorkspace === 'job_search' ? 'Job Search' : 'Outreach'

  return (
    <aside className="rounded-[24px] overflow-hidden relative flex flex-col h-[calc(100vh-56px)] max-h-[calc(100vh-56px)] sticky top-7">
      <img
        alt="Layered blue mountain ridges at dusk"
        src={MOUNTAIN_IMG}
        className="absolute inset-0 w-full h-full object-cover sidebar-mountain"
      />
      <div className="absolute inset-0 scrim" />
      <div className="relative flex flex-col h-full min-h-0 p-6 pb-7">
        {/* brand */}
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-full bg-white flex items-center justify-center shrink-0">
            <svg fill="none" height="18" viewBox="0 0 24 24" width="18">
              <path d="M3.4 11.3 20 4.5l-6.6 15.9-2.2-6.1-7.8-3Z" fill="#141d26" />
              <path d="m11.2 14.3 8.4-9.6" stroke="#141d26" strokeWidth="1.2" />
            </svg>
          </span>
          <div>
            <p className="font-display text-[22px] font-normal text-white leading-none">GetJob.AI</p>
          </div>
        </div>
        <p className="font-mono text-[11px] text-white/60 mt-2 ml-12">{workspaceLabel} workspace</p>

        {/* workspace switcher */}
        <WorkspaceSwitcher />

        {/* live status */}
        <div className="mt-5 inline-flex self-start items-center gap-2 rounded-full px-3.5 py-2 bg-[rgba(20,28,34,.45)] border border-white/20 backdrop-blur-sm shrink-0">
          <StatusDot color={degradedMode ? '#E8A552' : '#7FB069'} pulse={!degradedMode} />
          <span className="font-mono text-[10px] tracking-[0.14em] text-white/82 uppercase">
            {degradedMode ? 'Backend unreachable' : 'Live · daily 09:00 IST send'}
          </span>
        </div>

        {/* nav — scrolls independently so quota/account stay in view */}
        <nav className="mt-7 flex flex-col gap-[2px] flex-1 min-h-0 overflow-y-auto pr-1" aria-label="Primary">
          {NAV.length === 0 && (
            <p className="text-[12px] text-white/50 leading-snug px-1 py-2">
              {profileLoading
                ? 'Checking permissions…'
                : 'Navigation is unavailable until permissions load. Use Retry in the main panel.'}
            </p>
          )}
          {NAV.map(item => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'nav-item relative flex items-center gap-3 pl-4 pr-3 py-[11px] rounded-[14px] text-[15px] font-semibold',
                    isActive ? 'bg-white/10 text-white' : 'text-white/60 hover:text-white hover:bg-white/5'
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-white" />
                    )}
                    <Icon className="w-4 text-[14px] shrink-0" />
                    {item.label}
                    {item.badge === 'queue' && reviewCount > 0 && (
                      <span className="ml-auto font-mono text-[10px] px-2 py-[3px] rounded-full bg-amber/20 text-amber border border-amber/35">
                        {reviewCount}
                      </span>
                    )}
                    {item.badge === 'replies' && replyCount > 0 && (
                      <span className="ml-auto font-mono text-[10px] px-2 py-[3px] rounded-full bg-blue/25 text-blue-soft border border-blue/40">
                        {replyCount}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* bottom block — always in view; nav scrolls above it */}
        <div className="shrink-0 pt-5 flex flex-col gap-3">
          {/* daily quota — only shown in outreach workspace */}
          {profile && activeWorkspace === 'outreach' && (
            <>
              <div className="rounded-[18px] p-4 bg-[rgba(10,16,22,.42)] border border-white/12 backdrop-blur-[2px]">
                <div className="flex items-end justify-between">
                  <p className="font-mono text-[20px] text-white leading-none">
                    {quota.unavailable ? quota.sentLabel : <QuotaCount to={stats?.outreach?.sentToday ?? 0} />}{' '}
                    <span className="text-white/50 text-[15px]">/ {quota.capLabel}</span>
                  </p>
                  <span className="font-mono text-[9px] text-sage-bright tracking-wider">
                    {quota.unavailable ? 'unavailable' : `${quota.pct}%`}
                  </span>
                </div>
                <div className="mt-3 h-1 rounded-full bg-white/18 overflow-hidden">
                  <QuotaBar pct={quota.pct} />
                </div>
                <p className="font-mono text-[10px] text-white/60 mt-2.5 tracking-wide">
                  {quota.unavailable ? 'sent today (IST) — backend unreachable' : `sent today (IST) · ${stats?.outreach?.sentTotal ?? stats?.outreach?.sent ?? 0} all time`}
                </p>
              </div>
              <Pressable
                onClick={() => bulkApproveAndSend()}
                disabled={approve.disabled}
                title={approve.reason || undefined}
                aria-disabled={approve.disabled}
                className={cn(
                  'press btn-shimmer w-full rounded-full font-semibold text-[14px] py-3 transition-transform',
                  approve.disabled
                    ? 'bg-white/25 text-white/50 cursor-not-allowed'
                    : 'bg-white text-[#14202a] hover:-translate-y-px'
                )}
              >
                Approve &amp; send{approve.disabled && degradedMode ? '' : ` ${reviewCount}`}
              </Pressable>
              {approve.disabled && approve.reason && (
                <p className="font-mono text-[10px] text-white/50 text-center -mt-1">{approve.reason}</p>
              )}
            </>
          )}
          <AccountArea variant="sidebar" />
        </div>
      </div>
    </aside>
  )
}

const QuotaCount: React.FC<{ to: number }> = ({ to }) => {
  const text = useCountUp(to, { duration: 1500, delay: 300 })
  return <span>{text}</span>
}

const QuotaBar: React.FC<{ pct: number }> = ({ pct }) => {
  const [w, setW] = useState(0)
  React.useEffect(() => {
    const t = window.setTimeout(() => setW(pct), 500)
    return () => window.clearTimeout(t)
  }, [pct])
  return (
    <div className="h-full rounded-full bg-white/65 bar-grow" style={{ width: `${w}%` }} />
  )
}



/* ------------------------------------------------------------------ */
/* Header                                                               */
/* ------------------------------------------------------------------ */

const nowLabel = () => {
  const d = new Date()
  const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]} · ${hh}:${mm} IST`
}

const isActiveCampaign = (status: string | null | undefined) =>
  ['active', 'running'].includes(String(status || '').toLowerCase())

function DegradedBanner({ failedEndpoints, retryCount, onRetry }: { failedEndpoints: string[]; retryCount: number; onRetry: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const MAX_RETRIES = MAX_AUTO_RETRIES
  const exhausted = retryExhausted(retryCount, MAX_RETRIES)
  const BASE_DELAY = 5000
  const MAX_DELAY = 60000

  // Live countdown to next retry
  useEffect(() => {
    if (retryCount >= MAX_RETRIES || retrying) {
      setCountdown(0)
      return
    }
    const nextDelay = Math.min(MAX_DELAY, BASE_DELAY * Math.pow(2, retryCount))
    setCountdown(Math.ceil(nextDelay / 1000))

    const tick = window.setInterval(() => {
      setCountdown(prev => Math.max(0, prev - 1))
    }, 1000)
    return () => window.clearInterval(tick)
  }, [retryCount, retrying])

  // Terminal state keeps the failed-endpoint list visible by default.
  useEffect(() => {
    if (exhausted) setExpanded(true)
  }, [exhausted])

  const handleRetry = async () => {
    setRetrying(true)
    try {
      await onRetry()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <div className="recessed-sm rounded-[14px] border border-amber/30 bg-amber/5 overflow-hidden">
      <div className="px-5 py-3 flex items-center gap-3">
        <span className="w-2 h-2 rounded-full bg-amber animate-pulse shrink-0" />
        <p className="text-[12.5px] text-amber-ink font-semibold flex-1">
          {exhausted
            ? 'Backend still unreachable — automatic retries stopped. Data below is unavailable, not zero.'
            : 'Backend unreachable — live data unavailable.'}
          {failedEndpoints.length > 0 && (
            <>
              {' '}
              <button
                onClick={() => setExpanded(e => !e)}
                className="underline hover:text-amber transition-colors"
              >
                {expanded ? 'Hide details' : `${failedEndpoints.length} endpoint${failedEndpoints.length === 1 ? '' : 's'} failed`}
              </button>
            </>
          )}
          {' '}
          <button
            onClick={handleRetry}
            disabled={retrying}
            className="underline hover:text-amber transition-colors disabled:opacity-50"
          >
            {retrying ? 'Retrying…' : exhausted ? 'Retry now' : 'Retry'}
          </button>
          {retryCount > 0 && !exhausted && countdown > 0 && (
            <span className="font-mono text-[11px] text-amber-ink/60 ml-2">
              next retry in {countdown}s (attempt {retryCount + 1}/{MAX_RETRIES})
            </span>
          )}
        </p>
      </div>
      {expanded && failedEndpoints.length > 0 && (
        <div className="px-5 pb-3 pt-0">
          <div className="recessed rounded-[10px] px-3.5 py-2.5">
            <p className="font-mono text-[10px] uppercase tracking-wider text-amber-ink/60 mb-1.5">Failed endpoints</p>
            <div className="flex flex-wrap gap-1.5">
              {failedEndpoints.map(name => (
                <span key={name} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber/10 border border-amber/20 text-[11px] font-mono text-amber-ink">
                  <span className="w-1.5 h-1.5 rounded-full bg-terra shrink-0" />
                  {name}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const location = useLocation()
  const { stats, campaigns, contacts, refresh, loading, degradedMode, failedEndpoints, retryCount } = useApp()
  const { profile } = useUserProfile()
  const activeCampaigns = campaigns.filter(c => isActiveCampaign(c.status)).length
  const institutions = new Set(contacts.map(c => c.organization).filter(Boolean)).size
  const queued = stats?.reviewQueue ?? 0
  const { user } = useAuth()
  const displayName =
    (user?.user_metadata?.name as string | undefined)?.trim() ||
    (user?.user_metadata?.full_name as string | undefined)?.trim() ||
    (!degradedMode ? stats?.config?.senderName?.trim() : '') ||
    ''

  const activeWorkspace = profile?.active_workspace || 'outreach'
  const enabledModules = profile?.enabled_modules || []
  const NAV = getNavForWorkspace(activeWorkspace, enabledModules)

  const greeting = greetingText(new Date().getHours(), displayName)
  // Greeting belongs to the dashboard only; every other section gets its
  // own heading (Pipeline previously reused the dashboard greeting).
  const isDashboard = location.pathname === '/dashboard' || location.pathname === '/jobs/dashboard'
  const sectionLabel = NAV.find(item => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`))?.label
  const heading = isDashboard ? greeting : sectionLabel || greeting
  const summary = summaryText({
    degraded: degradedMode,
    loading: loading && !stats,
    activeCampaigns,
    institutions,
    queued,
  })

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-paper text-ink px-4 py-4 lg:px-7 lg:py-7 font-body">
      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-7 items-start max-w-[1720px] mx-auto">
        {/* Sidebar is desktop-first; small screens get a horizontal nav bar. */}
        <div className="hidden lg:block">
          <ConsoleRail />
        </div>

        <main className="flex flex-col gap-7 min-w-0">
          {/* degraded mode banner */}
          {degradedMode && (
            <DegradedBanner
              failedEndpoints={failedEndpoints}
              retryCount={retryCount}
              onRetry={() => refresh({ resetRetries: true })}
            />
          )}
          {/* mobile nav — horizontal scroll of the same sections */}
          <nav className="lg:hidden flex gap-2 overflow-x-auto pb-2 -mx-1 px-1 max-w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Primary">
            {NAV.map(item => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cn(
                      'press shrink-0 flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-semibold',
                      isActive ? 'recessed text-amber-ink' : 'raised-sm text-ink-dim'
                    )
                  }
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </NavLink>
              )
            })}
          </nav>
          {/* header */}
          <header className="stg flex items-start justify-between pt-2 px-1 flex-wrap gap-4 min-w-0">
            <div>
              <MonoLabel className="text-[12px] tracking-wide">{nowLabel()}</MonoLabel>
              <h1 className="font-display font-light text-[30px] sm:text-[40px] text-ink leading-[1.1] mt-1.5 break-words">{heading}</h1>
              <p className="text-[15px] text-ink-dim mt-1.5">{summary}</p>
            </div>
            <div className="flex items-center gap-3 pt-3">
              <Pressable
                onClick={() => refresh({ resetRetries: true })}
                className="press raised-sm w-12 h-12 rounded-[16px] flex items-center justify-center text-ink-dim"
                aria-label="Refresh data"
                title="Refresh data"
              >
                <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
              </Pressable>
              <AccountArea variant="header" />
            </div>
          </header>

          <RiseIn delay={120}>{children}</RiseIn>
        </main>
      </div>
    </div>
  )
}
