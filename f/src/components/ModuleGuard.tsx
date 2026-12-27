import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useUserProfile, type ModuleName } from '@/lib/UserProfileContext'
import { LoadingState } from '@/components/ui'
import { profileGateState } from '@/lib/async-state.js'

/**
 * Wraps a page route to enforce module-level access.
 *
 * Terminal states render an actionable panel in place. The previous
 * behaviour redirected to /dashboard, which is itself module-guarded, so
 * a failed profile fetch bounced between guards and presented as an
 * indefinite "Checking permissions…" hang.
 */
export function ModuleGuard({
  module: mod,
  children,
}: {
  module: ModuleName
  children: React.ReactNode
}) {
  const { profile, loading, error, retry } = useUserProfile()
  const [retrying, setRetrying] = useState(false)
  const gate = profileGateState({ loading, profile, error, module: mod })

  if (gate === 'loading') return <LoadingState label="Checking permissions…" />
  if (gate === 'allowed') return <>{children}</>

  const handleRetry = async () => {
    setRetrying(true)
    try {
      await retry()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <div className="card-n rounded-[20px] p-8 flex flex-col items-center gap-4 text-center" role="alert">
      <p className="font-display text-[18px] text-terra-ink">
        {gate === 'denied' ? 'This module is not enabled for your account' : 'Permissions unavailable'}
      </p>
      <p className="font-mono text-[11px] text-faint max-w-[55ch]">
        {gate === 'denied'
          ? `Your profile does not include the ${mod === 'job_search' ? 'Job Search' : 'Outreach'} module. If that is wrong, contact the workspace owner.`
          : error || 'Your permissions could not be loaded. The backend may be unreachable.'}
      </p>
      <div className="flex items-center gap-3">
        {gate === 'error' && (
          <button
            onClick={handleRetry}
            disabled={retrying}
            className="press raised-sm rounded-full px-5 py-2.5 text-[13px] font-semibold text-ink disabled:opacity-50"
          >
            {retrying ? 'Retrying…' : 'Retry'}
          </button>
        )}
        <Link
          to="/settings"
          className="press raised-sm rounded-full px-5 py-2.5 text-[13px] font-semibold text-ink"
        >
          Account &amp; settings
        </Link>
      </div>
    </div>
  )
}
