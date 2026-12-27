import dotenv from 'dotenv';

dotenv.config();

function getEnv(key, defaultValue = undefined) {
  const value = process.env[key];
  return value === undefined || value === '' ? defaultValue : value;
}

// First non-empty value among alternative variable names. Hosting
// integrations (e.g. Vercel's Supabase integration) sync their own names
// (SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_URL, ...); accepting
// those as fallbacks means the synced values work without manual copying.
// Exported for tests.
export function getEnvAny(keys, defaultValue = '') {
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined && value.trim() !== '') return value.trim();
  }
  return defaultValue;
}

// Safe default: anything that is not explicitly "development" is treated as
// production for security decisions. A deploy that forgets NODE_ENV must not
// silently enable development-only auth bypasses.
const nodeEnv = getEnv('NODE_ENV', 'production');
const isDevelopment = nodeEnv === 'development';
const isProduction = !isDevelopment;

const security = {
  // Server-side only. Never expose this to a browser bundle (no VITE_ prefix).
  adminApiKey: getEnv('ADMIN_API_KEY', ''),
  unsubscribeJwtSecret: getEnv('UNSUBSCRIBE_JWT_SECRET', ''),
  webhookSecret: getEnv('WEBHOOK_SECRET', ''),
};

// Fallback names are the ones Vercel's Supabase integration syncs, so a
// connected project works with no manual key copying. The service-role key
// is read server-side only; it must never reach a browser bundle.
const supabase = {
  url: getEnvAny(['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']),
  serviceKey: getEnvAny(['SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']),
  anonKey: getEnvAny(['SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']),
};

if (isProduction) {
  const problems = [];
  for (const [name, value] of [
    ['ADMIN_API_KEY', security.adminApiKey],
    ['UNSUBSCRIBE_JWT_SECRET', security.unsubscribeJwtSecret],
    ['WEBHOOK_SECRET', security.webhookSecret],
  ]) {
    if (!value) problems.push(`${name} is not set`);
    else if (value.length < 32) {
      problems.push(`${name} is too short (use at least 32 random characters, e.g. openssl rand -hex 32)`);
    }
  }
  for (const [name, value] of [
    ['SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)', supabase.url],
    ['SUPABASE_SERVICE_KEY (or SUPABASE_SERVICE_ROLE_KEY)', supabase.serviceKey],
    ['SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY)', supabase.anonKey],
  ]) {
    if (!value) problems.push(`${name} is not set`);
  }
  if (problems.length > 0) {
    throw new Error(
      `[Config Error] Refusing to start in production:\n- ${problems.join('\n- ')}\n` +
      'Set these in the deployment environment. For local development, set NODE_ENV=development explicitly.',
    );
  }
}

// Production base URL can never be localhost: a stale BASE_URL env var
// (or a missing one) must not leak into unsubscribe links, OAuth URLs,
// or the Settings screen. Prefer an explicit non-local BASE_URL, then
// Vercel's production host, then the canonical domain.
export function resolveBaseUrl(env = process.env, production = isProduction) {
  const clean = (v) => (typeof v === 'string' ? v.trim().replace(/\/$/, '') : '');
  const isLocal = (v) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(v);
  const explicit = clean(env.BASE_URL);
  if (explicit && !(production && isLocal(explicit))) return explicit;
  if (!production) return explicit || 'http://localhost:5000';
  const vercelHost = clean(env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelHost) return vercelHost.startsWith('http') ? vercelHost : `https://${vercelHost}`;
  return 'https://get-jobai.vercel.app';
}

const baseUrl = resolveBaseUrl();

export const config = Object.freeze({
  env: nodeEnv,
  isDevelopment,
  isProduction,
  port: parseInt(getEnv('PORT', '5000'), 10),
  baseUrl,

  // Comma-separated browser origins allowed by CORS. Empty = same-origin only.
  corsOrigins: getEnv('CORS_ORIGINS', '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),

  // Development auth bypass requires BOTH NODE_ENV=development and this
  // explicit opt-in. It can never trigger in a production deploy.
  allowDevAuthBypass: isDevelopment && getEnv('ALLOW_DEV_AUTH_BYPASS', 'false') === 'true',

  // The Gmail OAuth setup pages print a refresh token, so they stay off
  // unless explicitly enabled for a one-time setup session.
  enableGmailOauthSetup: getEnv('ENABLE_GMAIL_OAUTH_SETUP', 'false') === 'true',

  supabase,

  airtable: {
    token: getEnv('AIRTABLE_TOKEN', ''),
    baseId: getEnv('AIRTABLE_BASE_ID', ''),
    tableName: getEnv('AIRTABLE_TABLE_NAME', 'Outreach'),
  },

  smtp: {
    host: getEnv('SMTP_HOST', 'smtp.mailtrap.io'),
    port: parseInt(getEnv('SMTP_PORT', '587'), 10),
    secure: getEnv('SMTP_SECURE', 'false') === 'true',
    user: getEnv('SMTP_USER', ''),
    pass: getEnv('SMTP_PASS', ''),
    fromEmail: getEnv('MAIL_FROM_EMAIL', ''),
    fromName: getEnv('MAIL_FROM_NAME', 'Shahid'),
  },

  gmail: {
    clientId: getEnv('GMAIL_CLIENT_ID', ''),
    clientSecret: getEnv('GMAIL_CLIENT_SECRET', ''),
    // Same localhost guard: in production the callback must be the
    // public origin unless a real non-local URI is configured.
    redirectUri: (() => {
      const v = (getEnv('GMAIL_REDIRECT_URI', '') || '').trim();
      if (v && !(isProduction && /localhost|127\.0\.0\.1/.test(v))) return v;
      return `${baseUrl}/auth/google/callback`;
    })(),
    refreshToken: getEnv('GMAIL_REFRESH_TOKEN', ''),
  },

  ai: {
    apiKey: getEnv('OPENAI_API_KEY', ''),
    model: getEnv('OPENAI_MODEL', 'gpt-4o'),
  },

  outreach: {
    dailySendLimit: parseInt(getEnv('DAILY_SEND_LIMIT', '10'), 10),
    followup1Days: parseInt(getEnv('FOLLOWUP_1_DAYS', '7'), 10),
    followup2Days: parseInt(getEnv('FOLLOWUP_2_DAYS', '14'), 10),
    sendDelayMs: parseInt(getEnv('SEND_DELAY_MS', '2000'), 10),
    smtpConcurrency: parseInt(getEnv('SMTP_CONCURRENCY', '1'), 10),
  },

  processing: {
    personalizationConcurrency: parseInt(getEnv('PERSONALIZATION_CONCURRENCY', '5'), 10),
    // How many profiles the research batch job researches in parallel (kept
    // low on purpose — public web sources must be treated politely).
    researchConcurrency: parseInt(getEnv('RESEARCH_CONCURRENCY', '3'), 10),
  },

  apify: {
    token: getEnv('APIFY_TOKEN', ''),
  },

  composio: {
    apiKey: getEnv('COMPOSIO_API_KEY', ''),
  },

  security,
});
