import { Router } from 'express';
import { createClient } from '@supabase/supabase-js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { getUserProfile, invalidateProfileCache } from '../middleware/rbac.js';

export const authRouter = Router();

export const AUTH_UPSTREAM_MESSAGE =
  'Sign-in service is temporarily unreachable. Please try again shortly.';

// Supabase Auth surfaces network failures (paused project, wrong URL,
// DNS/TLS/socket errors, timeouts) as an error object whose message is
// the raw fetch failure, e.g. "fetch failed". That is an upstream outage,
// not a credential problem, and must never be shown to users or reported
// as 401: the frontend only falls back to direct Supabase sign-in when it
// can tell the backend could not reach the auth service.
const UPSTREAM_ERROR_PATTERN =
  /fetch failed|network|timed? ?out|timeout|aborted|econnrefused|econnreset|enotfound|eai_again|etimedout|socket hang up|und_err|getaddrinfo|certificate|tls|ssl/i;

export function classifyAuthError(error) {
  const message = String(error?.message || '');
  const code = String(error?.code || '');
  const status = Number(error?.status || 0);
  const name = String(error?.name || '');

  if (
    code === 'invalid_credentials' ||
    /invalid login credentials|invalid email or password/i.test(message)
  ) {
    return { kind: 'credentials', status: 401, message: 'Invalid email or password.' };
  }
  if (
    name === 'AuthRetryableFetchError' ||
    status === 0 && UPSTREAM_ERROR_PATTERN.test(message) ||
    status >= 500 ||
    UPSTREAM_ERROR_PATTERN.test(message)
  ) {
    return { kind: 'upstream', status: 503, message: AUTH_UPSTREAM_MESSAGE };
  }
  if (status === 429 || code === 'over_request_rate_limit') {
    return {
      kind: 'rate_limit',
      status: 429,
      message: 'Too many attempts. Please wait a moment and try again.',
    };
  }
  return { kind: 'other', status: 0, message };
}

function logAuthError(context, error, email) {
  // Real error stays server-side for diagnosis; passwords are never logged.
  logger.warn(`${context}:`, {
    error: error?.message,
    code: error?.code,
    status: error?.status,
    name: error?.name,
    ...(email ? { email } : {}),
  });
}

// Bound every Supabase Auth call so a hung upstream fails as a clear 503
// in seconds instead of leaving the user staring at a spinner.
const AUTH_FETCH_TIMEOUT_MS = 10_000;
function fetchWithTimeout(url, options) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS) });
}

function clientOptions() {
  return {
    auth: { persistSession: false },
    global: { fetch: fetchWithTimeout },
  };
}

// Test seam: API tests inject fake auth clients so login/signup error
// mapping runs in-process. Production code never calls this.
let testClients = null;
export function setAuthClientsForTests(clients) {
  testClients = clients;
}

function getServiceClient() {
  if (testClients?.service) return testClients.service;
  return createClient(config.supabase.url, config.supabase.serviceKey, clientOptions());
}

function getAnonClient() {
  if (testClients?.anon) return testClients.anon;
  if (!config.supabase.anonKey) return null;
  return createClient(config.supabase.url, config.supabase.anonKey, clientOptions());
}

// -------------------------------------------------------
// POST /auth/signup  { email, password, name? }
// -------------------------------------------------------
authRouter.post('/signup', async (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  try {
    const supabase = getServiceClient();
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // auto-confirm since there's no email server for confirmations
      user_metadata: name ? { name } : {},
    });

    if (error) {
      logAuthError('Signup failed', error, email);
      const classified = classifyAuthError(error);
      if (classified.kind === 'upstream' || classified.kind === 'rate_limit') {
        return res.status(classified.status).json({ error: classified.message });
      }
      return res.status(400).json({ error: classified.message || 'Signup failed.' });
    }

    // Sign in to get a session token
    const anon = getAnonClient();
    if (!anon) {
      return res.status(201).json({ message: 'Account created. Sign in.', userId: data.user.id });
    }

    const { data: session, error: signInErr } = await anon.auth.signInWithPassword({ email, password });
    if (signInErr) {
      // Account exists; only the session step failed. Say so honestly
      // instead of leaking the raw upstream error.
      logAuthError('Signup sign-in step failed', signInErr, email);
      const classified = classifyAuthError(signInErr);
      return res.status(201).json({
        message: classified.kind === 'upstream'
          ? `Account created. ${AUTH_UPSTREAM_MESSAGE}`
          : 'Account created. Sign in.',
        userId: data.user.id,
      });
    }

    logger.info(`User signed up: ${email}`);

    // Create RBAC profile row — first user gets owner, rest get college_operator
    try {
      const sb = getServiceClient();
      const { count } = await sb.from('user_profiles').select('id', { count: 'exact', head: true });
      const isFirstUser = !count || count === 0;
      const role = isFirstUser ? 'owner' : 'college_operator';
      const enabled_modules = isFirstUser ? ['outreach', 'job_search'] : ['outreach'];
      await sb.from('user_profiles').insert({
        user_id: data.user.id,
        role,
        enabled_modules,
        active_workspace: 'outreach',
      });
      logger.info(`Created user profile: ${email} (role=${role})`);
    } catch (profErr) {
      // Non-fatal: user can still log in, just won't have RBAC profile yet
      logger.warn('Failed to create user profile on signup:', { error: profErr.message });
    }

    res.status(201).json({
      user: { id: data.user.id, email: data.user.email, name: data.user.user_metadata?.name },
      session: session.session,
    });
  } catch (err) {
    logAuthError('Signup error', err, email);
    const classified = classifyAuthError(err);
    if (classified.kind === 'upstream') {
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// -------------------------------------------------------
// POST /auth/login  { email, password }
// -------------------------------------------------------
authRouter.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const anon = getAnonClient();
  if (!anon) {
    return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
  }

  try {
    const { data, error } = await anon.auth.signInWithPassword({ email, password });
    if (error) {
      logAuthError('Login failed', error, email);
      const classified = classifyAuthError(error);
      if (classified.kind === 'other') {
        // e.g. email not confirmed: a real account-state answer, shown
        // as-is, but never a raw network error (those classify upstream).
        return res.status(401).json({ error: classified.message || 'Login failed.' });
      }
      return res.status(classified.status).json({ error: classified.message });
    }

    logger.info(`User logged in: ${email}`);
    res.json({
      user: { id: data.user.id, email: data.user.email, name: data.user.user_metadata?.name },
      session: data.session,
    });
  } catch (err) {
    logAuthError('Login error', err, email);
    const classified = classifyAuthError(err);
    if (classified.kind === 'upstream') {
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// -------------------------------------------------------
// GET /auth/me  (requires Authorization: Bearer <token>)
// -------------------------------------------------------
authRouter.get('/me', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Not authenticated.' });
  }

  const token = authHeader.slice(7);
  const anon = getAnonClient();
  if (!anon) {
    return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
  }

  try {
    const { data: { user }, error } = await anon.auth.getUser(token);
    if (error && classifyAuthError(error).kind === 'upstream') {
      logAuthError('Auth token check failed', error);
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }

    res.json({
      user: { id: user.id, email: user.email, name: user.user_metadata?.name },
    });
  } catch (err) {
    logAuthError('Auth/me error', err);
    if (classifyAuthError(err).kind === 'upstream') {
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// -------------------------------------------------------
// GET /auth/profile  (RBAC profile: role, modules, workspace)
// -------------------------------------------------------
authRouter.get('/profile', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Not authenticated.' });
  }

  const token = authHeader.slice(7);
  const anon = getAnonClient();
  if (!anon) {
    return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
  }

  try {
    const { data: { user }, error } = await anon.auth.getUser(token);
    if (error && classifyAuthError(error).kind === 'upstream') {
      logAuthError('Auth token check failed', error);
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }

    const profile = await getUserProfile(user.id);
    if (!profile) {
      // No profile yet — return defaults
      return res.json({
        success: true,
        profile: {
          role: 'college_operator',
          enabled_modules: ['outreach'],
          active_workspace: 'outreach',
        },
      });
    }

    res.json({ success: true, profile });
  } catch (err) {
    logAuthError('Auth/profile error', err);
    if (classifyAuthError(err).kind === 'upstream') {
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// -------------------------------------------------------
// PUT /auth/profile/workspace  { workspace: 'outreach' | 'job_search' }
// -------------------------------------------------------
authRouter.put('/profile/workspace', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Not authenticated.' });
  }

  const token = authHeader.slice(7);
  const anon = getAnonClient();
  if (!anon) {
    return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
  }

  try {
    const { data: { user }, error } = await anon.auth.getUser(token);
    if (error && classifyAuthError(error).kind === 'upstream') {
      logAuthError('Auth token check failed', error);
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    if (error || !user) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }

    const { workspace } = req.body;
    if (!workspace || !['outreach', 'job_search'].includes(workspace)) {
      return res.status(400).json({ error: 'Invalid workspace. Must be "outreach" or "job_search".' });
    }

    // Check if user has the module for the requested workspace
    const profile = await getUserProfile(user.id);
    if (!profile) {
      return res.status(403).json({ error: 'No user profile found.' });
    }

    const moduleForWorkspace = workspace; // workspace name === module name
    if (profile.role !== 'owner' && !profile.enabled_modules.includes(moduleForWorkspace)) {
      return res.status(403).json({ error: `Your account does not have access to the "${workspace}" workspace.` });
    }

    // Update active_workspace
    const sb = getServiceClient();
    const { error: updateErr } = await sb
      .from('user_profiles')
      .update({ active_workspace: workspace })
      .eq('user_id', user.id);

    if (updateErr) throw updateErr;

    invalidateProfileCache(user.id);
    res.json({ success: true, active_workspace: workspace });
  } catch (err) {
    logAuthError('Workspace switch error', err);
    if (classifyAuthError(err).kind === 'upstream') {
      return res.status(503).json({ error: AUTH_UPSTREAM_MESSAGE });
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// -------------------------------------------------------
// POST /auth/logout  (client-side clears tokens, this is a formality)
// -------------------------------------------------------
authRouter.post('/logout', async (req, res) => {
  res.json({ message: 'Logged out.' });
});
