import React from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { Home, Search, Send, FlaskConical, Activity, Sparkles, Disc, Cpu } from 'lucide-react'
import { cn } from '@/lib/utils'

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/outreach', label: 'Outreach', icon: Send },
  { to: '/evals', label: 'Evals', icon: FlaskConical },
  { to: '/metrics', label: 'Metrics', icon: Activity },
  { to: '/dynamo-demo', label: 'Dynamo Demo', icon: Disc },
  { to: '/mapreduce-demo', label: 'MapReduce Demo', icon: Cpu },
]

export function isDemoModeActive(search = ''): boolean {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(search || window.location.search)
  if (params.get('demo') === '1') {
    window.sessionStorage.setItem('getjob_demo_mode', '1')
    return true
  }
  return window.sessionStorage.getItem('getjob_demo_mode') === '1'
}

export function RagShell({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  const location = useLocation()
  const demoMode = isDemoModeActive(location.search)

  return (
    <div className="min-h-screen flex flex-col bg-paper text-ink font-body">
      <header className="border-b border-ink/10 bg-paper/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2.5 font-display text-xl text-ink">
              <span className="w-8 h-8 rounded-full bg-ink text-paper flex items-center justify-center text-xs font-mono font-bold">
                GJ
              </span>
              GetJob.AI
            </Link>
            {demoMode && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-amber/15 text-amber-ink border border-amber/30">
                <Sparkles className="w-3 h-3" />
                ?demo=1
              </span>
            )}
          </div>

          <nav className="flex items-center gap-1.5 flex-wrap">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors',
                      isActive
                        ? 'bg-ink text-paper'
                        : 'text-ink-dim hover:text-ink hover:bg-ink/5'
                    )
                  }
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </NavLink>
              )
            })}
            <Link
              to="/login"
              className="ml-1 px-3 py-1.5 rounded-full text-[12px] font-mono border border-ink/15 text-ink-dim hover:text-ink"
            >
              Console
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <h1 className="font-display text-3xl text-ink">{title}</h1>
          {subtitle && <p className="text-sm text-ink-dim mt-1">{subtitle}</p>}
        </div>
        {children}
      </main>

      <footer className="border-t border-ink/10 bg-paper py-5 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-ink-dim">
          <span className="font-mono font-semibold text-ink">
            RAG-inspired (Simplified) + Demo · Inspired by Lewis et al. (2020)
          </span>
          <span className="font-mono">
            Hybrid Retrieval (BM25 + pgvector fallback) · MapReduce-inspired (/mapreduce-demo) · Dynamo-inspired (/dynamo-demo)
          </span>
        </div>
      </footer>
    </div>
  )
}
