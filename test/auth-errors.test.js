import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/test-server.mjs';
import { classifyAuthError, setAuthClientsForTests } from '../src/routes/auth.routes.js';

// Regression: live login showed raw "fetch failed" as HTTP 401 when the
// backend could not reach Supabase Auth. Upstream/network failures must
// be 503 with a human message (so the frontend can fall back to direct
// Supabase sign-in); genuine wrong credentials stay 401.

let server;
before(async () => { server = await startTestServer(); });
after(async () => { await server.close(); });

function anonWith(signInWithPassword, getUser) {
  return {
    auth: {
      signInWithPassword,
      getUser: getUser || (async () => ({ data: { user: null }, error: { message: 'invalid token' } })),
    },
  };
}

async function post(path, body) {
  const res = await fetch(`${server.base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test('classifyAuthError: fetch failed is upstream, invalid credentials is credentials', () => {
  assert.equal(classifyAuthError({ message: 'fetch failed' }).kind, 'upstream');
  assert.equal(classifyAuthError({ message: 'fetch failed' }).status, 503);
  assert.equal(
    classifyAuthError({ message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 }).kind,
    'credentials',
  );
  assert.equal(classifyAuthError({ name: 'AuthRetryableFetchError', message: 'x' }).kind, 'upstream');
  assert.equal(classifyAuthError({ message: 'Email not confirmed', status: 400 }).kind, 'other');
});

test('login: upstream fetch failure -> 503 human message, never raw fetch failed', async () => {
  setAuthClientsForTests({
    anon: anonWith(async () => ({ data: null, error: { message: 'fetch failed' } })),
  });
  const { status, body } = await post('/api/auth/login', { email: 'a@example.com', password: 'dummy-pass' });
  assert.equal(status, 503);
  assert.match(body.error, /temporarily unreachable/i);
  assert.doesNotMatch(JSON.stringify(body), /fetch failed/i);
});

test('login: thrown timeout -> 503 human message', async () => {
  setAuthClientsForTests({
    anon: anonWith(async () => { throw new Error('The operation was aborted due to timeout'); }),
  });
  const { status, body } = await post('/api/auth/login', { email: 'a@example.com', password: 'dummy-pass' });
  assert.equal(status, 503);
  assert.match(body.error, /temporarily unreachable/i);
});

test('login: invalid credentials -> 401 clear message, not an outage', async () => {
  setAuthClientsForTests({
    anon: anonWith(async () => ({
      data: null,
      error: { message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 },
    })),
  });
  const { status, body } = await post('/api/auth/login', { email: 'a@example.com', password: 'wrong-pass' });
  assert.equal(status, 401);
  assert.equal(body.error, 'Invalid email or password.');
});

test('signup: upstream failure creating user -> 503 human message', async () => {
  setAuthClientsForTests({
    service: { auth: { admin: { createUser: async () => ({ data: null, error: { message: 'fetch failed' } }) } } },
    anon: anonWith(async () => ({ data: null, error: { message: 'fetch failed' } })),
  });
  const { status, body } = await post('/api/auth/signup', { email: 'a@example.com', password: 'dummy-pass' });
  assert.equal(status, 503);
  assert.doesNotMatch(JSON.stringify(body), /fetch failed/i);
});

test('signup: account created but sign-in step upstream -> 201 honest message, no raw error', async () => {
  setAuthClientsForTests({
    service: {
      auth: {
        admin: {
          createUser: async () => ({
            data: { user: { id: 'u1', email: 'a@example.com', user_metadata: {} } },
            error: null,
          }),
        },
      },
      from: () => ({
        select: () => Promise.resolve({ count: 1 }),
        insert: async () => ({ error: null }),
      }),
    },
    anon: anonWith(async () => ({ data: null, error: { message: 'fetch failed' } })),
  });
  const { status, body } = await post('/api/auth/signup', { email: 'a@example.com', password: 'dummy-pass' });
  assert.equal(status, 201);
  assert.match(body.message, /Account created/);
  assert.doesNotMatch(JSON.stringify(body), /fetch failed/i);
});

test('me: upstream token check -> 503, not invalid token', async () => {
  setAuthClientsForTests({
    anon: anonWith(
      async () => ({ data: null, error: { message: 'fetch failed' } }),
      async () => ({ data: { user: null }, error: { message: 'fetch failed' } }),
    ),
  });
  const res = await fetch(`${server.base}/api/auth/me`, {
    headers: { Authorization: 'Bearer dummy-token' },
  });
  const body = await res.json();
  assert.equal(res.status, 503);
  assert.match(body.error, /temporarily unreachable/i);
  setAuthClientsForTests(null);
});
