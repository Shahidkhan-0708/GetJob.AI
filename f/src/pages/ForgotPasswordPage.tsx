import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/AuthContext';

export default function ForgotPasswordPage() {
  const { requestPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    const result = await requestPasswordReset(email);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
    } else {
      setSent(true);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0f1419] px-4">
      <div className="w-full max-w-sm">
        <a href="/login" className="flex items-center gap-2 text-white/60 hover:text-white text-sm mb-8 transition-colors">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
          Back to sign in
        </a>

        <p className="text-white text-xl font-bold tracking-tight mb-8">GetJob.AI</p>
        <h1 className="text-white text-2xl font-semibold mb-2">Forgot your password?</h1>
        <p className="text-white/50 text-sm mb-8">
          Enter the email you signed up with and we will send you a link to set a new password.
        </p>

        {sent ? (
          <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-4 py-3 text-emerald-300 text-sm">
            If an account exists for {email}, a password reset link is on its way. Check your inbox
            and spam folder, then follow the link to set a new password.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="forgot-email" className="block text-white/70 text-sm font-medium mb-1.5">
                Email <span aria-hidden="true" className="text-white/40">*</span>
              </label>
              <input
                id="forgot-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2.5 text-white text-sm placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20 transition"
                placeholder="you@example.com"
              />
            </div>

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
              {submitting ? 'Sending reset link…' : 'Send reset link'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
