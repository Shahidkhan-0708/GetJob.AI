import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from './supabase';

interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signUp: (email: string, password: string, name?: string) => Promise<{ error?: string }>;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signInWithGoogle: () => Promise<{ error?: string }>;
  requestPasswordReset: (email: string) => Promise<{ error?: string }>;
  updatePassword: (password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  getAccessToken: () => string | null;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

const AUTH_UNREACHABLE_MESSAGE =
  'Sign-in service is temporarily unreachable. Please try again shortly.';

// Supabase and older deployed backends can surface a network failure as
// the raw message "fetch failed". That is an outage, not wrong
// credentials: it should trigger the direct-Supabase fallback and, if
// that also fails, a human message — never the raw text.
const UPSTREAM_ERROR_PATTERN =
  /fetch failed|network|timed? ?out|timeout|aborted|econnrefused|econnreset|enotfound|eai_again|etimedout|socket hang up|failed to fetch|load failed/i;

function isUpstreamAuthFailure(status: number, message?: string): boolean {
  return status === 502 || status === 503 || status === 504 ||
    (!!message && UPSTREAM_ERROR_PATTERN.test(message));
}

function humanAuthError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  if (UPSTREAM_ERROR_PATTERN.test(message)) return AUTH_UNREACHABLE_MESSAGE;
  if (/invalid login credentials|invalid email or password/i.test(message)) {
    return 'Invalid email or password.';
  }
  if (/user already registered|already been registered/i.test(message)) {
    return 'An account with this email already exists. Try signing in.';
  }
  return message;
}


export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(/\/$/, '')

  useEffect(() => {
    // If Supabase isn't configured, skip auth and let the user in with dev bypass.
    if (!supabaseConfigured) {
      setLoading(false);
      return;
    }

    // Get initial session
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      setLoading(false);
    }).catch(() => {
      // Supabase unreachable — let the user through; API calls will use bypass auth or fail gracefully.
      setLoading(false);
    });

    // Listen for changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
    });

    return () => subscription.unsubscribe();
  }, [supabaseConfigured]);

  // Direct-to-Supabase fallbacks, used when the backend cannot reach the
  // auth service (503, non-JSON proxy failure, thrown fetch, or the
  // legacy raw "fetch failed" message from an older deployed backend).
  const directSignIn = async (email: string, password: string) => {
    if (!supabaseConfigured) return { error: AUTH_UNREACHABLE_MESSAGE };
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { error: humanAuthError(error.message, 'Login failed.') };
      return {};
    } catch (err: any) {
      return { error: humanAuthError(err?.message, AUTH_UNREACHABLE_MESSAGE) };
    }
  };

  const directSignUp = async (email: string, password: string, name?: string) => {
    if (!supabaseConfigured) return { error: AUTH_UNREACHABLE_MESSAGE };
    try {
      const { data: sbData, error: sbErr } = await supabase.auth.signUp({
        email,
        password,
        options: { data: name ? { name } : {} },
      });
      if (sbErr) return { error: humanAuthError(sbErr.message, 'Signup failed.') };
      if (sbData.session) {
        await supabase.auth.setSession(sbData.session);
      }
      return {};
    } catch (err: any) {
      return { error: humanAuthError(err?.message, AUTH_UNREACHABLE_MESSAGE) };
    }
  };

  const signUp = async (email: string, password: string, name?: string) => {
    try {
      let res = await fetch(`${API_BASE}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name }),
      });
      if (res.status === 404) {
        res = await fetch(`${API_BASE}/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, name }),
        });
      }

      const contentType = res.headers.get('content-type') || '';
      let data: any = {};
      if (contentType.includes('application/json')) {
        data = await res.json().catch(() => ({}));
      } else {
        await res.text().catch(() => '');
        if (!res.ok) return directSignUp(email, password, name);
      }

      if (!res.ok) {
        const message = data.error || data.message;
        if (isUpstreamAuthFailure(res.status, message)) {
          return directSignUp(email, password, name);
        }
        return { error: humanAuthError(message, 'Signup failed.') };
      }

      // Auto-login after signup
      if (data.session) {
        await supabase.auth.setSession(data.session);
      }
      return {};
    } catch {
      // Backend unreachable at the network level: try direct Supabase.
      return directSignUp(email, password, name);
    }
  };

  const signIn = async (email: string, password: string) => {
    try {
      let res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (res.status === 404) {
        res = await fetch(`${API_BASE}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
      }

      const contentType = res.headers.get('content-type') || '';
      let data: any = {};
      if (contentType.includes('application/json')) {
        data = await res.json().catch(() => ({}));
      } else if (!res.ok) {
        // HTML/non-JSON or proxy failure: fall back to direct Supabase.
        return directSignIn(email, password);
      }

      if (!res.ok) {
        const message = data.error || data.message;
        // Upstream outage (including legacy "fetch failed" as 401):
        // fall back. Genuine invalid credentials (401 with a credential
        // message) must not fall back or mask as an outage.
        if (isUpstreamAuthFailure(res.status, message)) {
          return directSignIn(email, password);
        }
        return { error: humanAuthError(message, 'Login failed.') };
      }

      if (data.session) {
        await supabase.auth.setSession(data.session);
      }
      return {};
    } catch {
      return directSignIn(email, password);
    }
  };

  const signInWithGoogle = async () => {
    if (!supabaseConfigured) {
      return { error: 'Google sign-in is unavailable because authentication is not configured on this deployment.' };
    }
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/dashboard` },
      });
      if (error) {
        if (/provider.*not enabled|unsupported provider/i.test(error.message)) {
          return { error: 'Google sign-in is not enabled yet. Please use email and password.' };
        }
        return { error: humanAuthError(error.message, 'Google sign-in failed. Please try again.') };
      }
      return {};
    } catch (err: any) {
      return { error: humanAuthError(err?.message, AUTH_UNREACHABLE_MESSAGE) };
    }
  };

  const requestPasswordReset = async (email: string) => {
    if (!supabaseConfigured) {
      return { error: 'Password reset is unavailable because authentication is not configured on this deployment.' };
    }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) return { error: humanAuthError(error.message, 'Password reset failed. Please try again.') };
      return {};
    } catch (err: any) {
      return { error: humanAuthError(err?.message, AUTH_UNREACHABLE_MESSAGE) };
    }
  };

  const updatePassword = async (password: string) => {
    if (!supabaseConfigured) {
      return { error: 'Password reset is unavailable because authentication is not configured on this deployment.' };
    }
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { error: humanAuthError(error.message, 'Password update failed. Please try again.') };
      return {};
    } catch (err: any) {
      return { error: humanAuthError(err?.message, AUTH_UNREACHABLE_MESSAGE) };
    }
  };

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } finally {
      // Clear local session even if the network call fails, so the UI
      // never stays signed in after an explicit sign-out.
      setSession(null);
    }
  }, []);

  // Stable identity: consumers key effects on this, and a new function
  // every render would refetch the profile in a loop.
  const getAccessToken = useCallback(() => session?.access_token ?? null, [session]);

  return (
    <AuthContext.Provider value={{
      // When Supabase isn't configured, synthesize a minimal user so the app renders.
      user: session?.user ?? (!supabaseConfigured ? { id: 'dev-user', email: 'dev@local' } as any : null),
      session,
      loading,
      signUp,
      signIn,
      signInWithGoogle,
      requestPasswordReset,
      updatePassword,
      signOut,
      getAccessToken,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
