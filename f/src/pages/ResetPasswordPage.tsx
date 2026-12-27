import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/AuthContext';
import { supabase } from '../lib/supabase';
import { PasswordField } from '../components/PasswordField';

export default function ResetPasswordPage() {
  const { updatePassword } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // The reset email link returns here with a recovery session in the URL,
    // which the Supabase client picks up (detectSessionInUrl). Only allow
    // setting a new password when that session actually exists.
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      setReady(!!data.session);
      setChecking(false);
    }).catch(() => {
      if (cancelled) return;
      setReady(false);
      setChecking(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || session) {
        setReady(true);
        setChecking(false);
      }
    });
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    const result = await updatePassword(password);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
    } else {
      navigate('/dashboard', { replace: true });
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0f1419] px-4">
      <div className="w-full max-w-sm">
        <p className="text-white text-xl font-bold tracking-tight mb-8">GetJob.AI</p>
        <h1 className="text-white text-2xl font-semibold mb-2">Set a new password</h1>

        {checking ? (
          <p className="text-white/50 text-sm">Checking your reset link…</p>
        ) : !ready ? (
          <>
            <p className="text-white/50 text-sm mb-8">
              This reset link is missing, expired, or already used. Request a fresh link and open
              it from the same browser.
            </p>
            <a
              href="/forgot-password"
              className="inline-block bg-white text-[#141d26] font-semibold py-2.5 px-6 rounded-lg text-sm hover:-translate-y-0.5 transition-transform"
            >
              Request a new reset link
            </a>
          </>
        ) : (
          <>
            <p className="text-white/50 text-sm mb-8">Choose a new password for your account.</p>
            <form onSubmit={handleSubmit} className="space-y-4">
              <PasswordField
                id="reset-password"
                label="New password"
                value={password}
                onChange={setPassword}
                placeholder="At least 6 characters"
                autoComplete="new-password"
                minLength={6}
              />
              <PasswordField
                id="reset-confirm"
                label="Confirm new password"
                value={confirm}
                onChange={setConfirm}
                placeholder="Repeat your new password"
                autoComplete="new-password"
                minLength={6}
              />

              {error && (
                <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-2.5 text-red-400 text-sm">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-white text-[#141d26] font-semibold py-2.5 rounded-lg text-sm hover:-translate-y-0.5 transition-transform disabled:opacity-50 disabled:transform-none"
              >
                {submitting ? 'Updating password…' : 'Update password'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
