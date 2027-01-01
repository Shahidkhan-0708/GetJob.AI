import React from 'react'
import { useApp } from '@/lib/AppContext'
import { useAuth } from '@/lib/AuthContext'
import { useUserProfile } from '@/lib/UserProfileContext'
import { RiseIn } from '@/components/motion'
import { Card, SectionTitle, MonoLabel } from '@/components/ui'
import { ServiceHealth } from '@/components/widgets'

export const SettingsPage: React.FC = () => {
  const { stats, degradedMode, health } = useApp()
  const { user } = useAuth()
  const { profile, error: profileError } = useUserProfile()
  // Placeholder config must never read as real values when the backend
  // is unreachable.
  const unavailable = 'Unavailable — backend unreachable'
  const model = degradedMode ? unavailable : stats?.config?.aiModel || '—'
  const cfg = (value: string) => (degradedMode ? unavailable : value)
  const displayName =
    (user?.user_metadata?.name as string | undefined)?.trim() ||
    (user?.user_metadata?.full_name as string | undefined)?.trim() ||
    ''

  return (
    <div className="flex flex-col gap-7">
      <RiseIn delay={40}>
        <Card className="p-6">
          <SectionTitle className="text-[18px]">Account</SectionTitle>
          <div className="recessed rounded-[16px] p-5 flex flex-col gap-3 mt-4">
            {displayName && <ConfigRow label="Name" value={displayName} />}
            <ConfigRow label="Email" value={user?.email || '—'} />
            <ConfigRow
              label="Role & modules"
              value={
                profile
                  ? `${String(profile.role || '').replace('_', ' ')} · ${(profile.enabled_modules ?? []).join(' + ') || 'no modules'}`
                  : profileError || 'Permissions unavailable'
              }
            />
          </div>
        </Card>
      </RiseIn>
      <RiseIn delay={80}>
        <Card className="p-6">
          <SectionTitle className="text-[18px]">Integrations</SectionTitle>
          <p className="text-[13px] text-faint mt-0.5 mb-4">
            Live health checks run every 60s. Green means the service actually authenticated;
            amber means credentials are configured but not verified; red means the check failed.
          </p>
          <ServiceHealth />
          {health?.gmail?.status === 'error' && (
            <div className="mt-4 rounded-[14px] border border-amber/40 bg-amber/10 px-4 py-3">
              <p className="text-[13px] font-semibold text-ink">Gmail needs reconnecting</p>
              <p className="font-mono text-[11px] text-ink-dim mt-1 leading-relaxed">
                {health.gmail.detail || 'Gmail authorization failed.'} Reply detection stays paused
                until a fresh refresh token is saved; sending via SMTP is unaffected. The OAuth setup
                page is intentionally disabled in production and is only enabled by the admin for one
                reconnect session.
              </p>
            </div>
          )}
        </Card>
      </RiseIn>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-7 items-start">
        <RiseIn delay={120}>
          <Card>
            <SectionTitle className="text-[18px]">AI model</SectionTitle>
            <p className="text-[13px] text-faint mt-0.5 mb-4">Used for personalization & reply classification</p>
            <div className="recessed rounded-[16px] p-5 flex items-center justify-between">
              <span className="font-mono text-[13px] text-ink">{model}</span>
              <span className="font-mono text-[10px] text-faint">{degradedMode ? 'backend unreachable' : 'live from backend'}</span>
            </div>
            <p className="font-mono text-[10px] text-faint mt-4">
              Set the model with <span className="text-ink-dim">OPENAI_MODEL</span> in the backend .env — this console reflects it read-only.
            </p>
          </Card>
        </RiseIn>

        <RiseIn delay={200}>
          <Card>
            <SectionTitle className="text-[18px]">Dispatch</SectionTitle>
            <p className="text-[13px] text-faint mt-0.5 mb-4">Current limits from the backend</p>
            <div className="recessed rounded-[16px] p-5 flex flex-col gap-3">
              <ConfigRow label="Daily send limit" value={cfg(String(stats?.config?.dailySendLimit ?? '—'))} />
              <ConfigRow label="Follow-up 1" value={cfg(stats?.config?.followup1Days != null ? `${stats.config?.followup1Days} days` : '—')} />
              <ConfigRow label="Follow-up 2" value={cfg(stats?.config?.followup2Days != null ? `${stats.config?.followup2Days} days` : '—')} />
              <ConfigRow label="Send delay" value={cfg(stats?.config?.sendDelayMs != null ? `${((stats.config?.sendDelayMs ?? 0) / 1000).toFixed(0)}s` : '—')} />
              <ConfigRow label="SMTP concurrency" value={cfg(String(stats?.config?.smtpConcurrency ?? '—'))} />
              <ConfigRow label="SMTP host" value={cfg(stats?.config?.smtpHost || '—')} />
              <ConfigRow label="Sender" value={cfg(stats?.config?.senderEmail ? `${stats.config?.senderName || ''} <${stats.config?.senderEmail}>`.trim() : '—')} />
              <ConfigRow label="Base URL" value={cfg(stats?.config?.baseUrl || '—')} />
            </div>
          </Card>
        </RiseIn>
      </div>

      <p className="font-mono text-[10px] text-faint px-1">
        <MonoLabel className="inline">v1 scope:</MonoLabel> connection status and configuration only. Live OAuth/API
        connections happen on the backend — this screen never fakes a successful link.
      </p>
    </div>
  )
}

const ConfigRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between gap-4">
    <span className="text-[12px] font-semibold text-ink-dim">{label}</span>
    <span className="font-mono text-[11.5px] text-ink truncate" title={value}>{value}</span>
  </div>
)

