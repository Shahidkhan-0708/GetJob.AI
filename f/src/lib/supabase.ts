import { createClient } from '@supabase/supabase-js';

// Single source for the browser Supabase config. VITE_ names are this
// app's own; NEXT_PUBLIC_ names are what Vercel's Supabase integration
// syncs, accepted as fallbacks so a connected project works without
// manual copying. Only the public URL and anon key are read here — the
// service-role key and POSTGRES_* variables are server-side only and
// must never be referenced in frontend code.
function pickEnv(...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = (value || '').trim();
    if (trimmed) return trimmed;
  }
  return '';
}

const rawUrl = pickEnv(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.NEXT_PUBLIC_SUPABASE_URL,
);
const rawKey = pickEnv(
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const isValidUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://');

export const supabaseConfigured = !!(isValidUrl && rawKey);

const supabaseUrl = isValidUrl ? rawUrl : 'https://placeholder.supabase.co';
const supabaseAnonKey = rawKey || 'placeholder';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: supabaseConfigured,
    persistSession: supabaseConfigured,
    detectSessionInUrl: supabaseConfigured,
  },
});
