import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react'
import { useAuth } from './AuthContext'
import { supabase } from './supabase'
import { fetchWithTimeout, withTimeout, PROFILE_FETCH_TIMEOUT_MS } from './async-state.js'
import { normalizeProfile } from './normalize.js'

export type ModuleName = 'outreach' | 'job_search'
export type WorkspaceName = 'outreach' | 'job_search'
export type UserRole = 'owner' | 'admin' | 'college_operator'

export interface UserProfile {
  role: UserRole
  enabled_modules: ModuleName[]
  active_workspace: WorkspaceName
}

interface UserProfileState {
  profile: UserProfile | null
  loading: boolean
  error: string | null
  retry: () => Promise<void>
  switchWorkspace: (workspace: WorkspaceName) => Promise<void>
  hasModule: (module: ModuleName) => boolean
}

const UserProfileContext = createContext<UserProfileState | undefined>(undefined)
const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(/\/$/, '')

const PROFILE_UNAVAILABLE =
  'Your permissions could not be loaded. The backend may be unreachable — retry, or sign out and back in.'


export function UserProfileProvider({ children }: { children: ReactNode }) {
  const { user, getAccessToken } = useAuth()
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Sequence number so a slow, superseded fetch cannot overwrite a newer
  // result (or resurrect the loading state after a terminal error).
  const requestSeq = useRef(0)

  const fetchProfile = useCallback(async () => {
    const seq = ++requestSeq.current
    const isCurrent = () => requestSeq.current === seq

    if (!user) {
      setProfile(null)
      setError(null)
      setLoading(false)
      return
    }

    setLoading(true)
    try {
      const token = getAccessToken()
      const headers: Record<string, string> = {}
      if (token) {
        headers['Authorization'] = `Bearer ${token}`
      } else if (import.meta.env.DEV) {
        headers['x-bypass-auth'] = 'true'
      }

      // Every attempt is deadline-bounded: a hung backend must reach a
      // terminal error state, never an indefinite "Checking permissions…".
      const attempts: Array<() => Promise<UserProfile | null>> = [
        async () => {
          const res = await fetchWithTimeout(
            fetch,
            `${API_BASE}/api/user/profile`,
            { headers },
            PROFILE_FETCH_TIMEOUT_MS
          )
          if (!res.ok) return null
          const data = await res.json().catch(() => null)
          return normalizeProfile(data?.profile)
        },
        async () => {
          const { data } = await withTimeout(
            supabase
              .from('user_profiles')
              .select('role, enabled_modules, active_workspace')
              .eq('user_id', user.id)
              .maybeSingle(),
            PROFILE_FETCH_TIMEOUT_MS,
            'Profile lookup timed out'
          )
          return normalizeProfile(data)
        },
        async () => {
          const res = await fetchWithTimeout(
            fetch,
            `${API_BASE}/api/auth/profile`,
            { headers: token ? { Authorization: `Bearer ${token}` } : {} },
            PROFILE_FETCH_TIMEOUT_MS
          )
          if (!res.ok) return null
          const data = await res.json().catch(() => null)
          return normalizeProfile(data?.profile)
        },
      ]

      for (const attempt of attempts) {
        try {
          const result = await attempt()
          if (!isCurrent()) return
          if (result) {
            setProfile(result)
            setError(null)
            return
          }
        } catch {
          // Try the next source; total failure is handled below.
          if (!isCurrent()) return
        }
      }

      // Never silently grant modules: an unconfirmed profile is an
      // explicit permissions-unavailable state, not a default owner.
      if (isCurrent()) {
        setProfile(null)
        setError(PROFILE_UNAVAILABLE)
      }
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [user, getAccessToken])

  useEffect(() => {
    fetchProfile()
  }, [fetchProfile])

  const switchWorkspace = useCallback(async (workspace: WorkspaceName) => {
    const token = getAccessToken()
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    } else if (import.meta.env.DEV) {
      headers['x-bypass-auth'] = 'true'
    } else {
      return
    }

    try {
      const res = await fetchWithTimeout(
        fetch,
        `${API_BASE}/api/user/workspace`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ workspace }),
        },
        PROFILE_FETCH_TIMEOUT_MS
      )

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to switch workspace')
      }

      setProfile(prev => prev ? { ...prev, active_workspace: workspace } : null)
    } catch (err) {
      setError((err as Error).message)
      throw err
    }
  }, [getAccessToken])

  const hasModule = useCallback((module: ModuleName): boolean => {
    if (!profile) return false
    if (profile.role === 'owner') return true
    return Array.isArray(profile.enabled_modules) && profile.enabled_modules.includes(module)
  }, [profile])

  return (
    <UserProfileContext.Provider
      value={{ profile, loading, error, retry: fetchProfile, switchWorkspace, hasModule }}
    >
      {children}
    </UserProfileContext.Provider>
  )
}

export function useUserProfile() {
  const ctx = useContext(UserProfileContext)
  if (!ctx) throw new Error('useUserProfile must be used within UserProfileProvider')
  return ctx
}
