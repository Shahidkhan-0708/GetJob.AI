import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEnvAny } from '../src/config/env.js';

// Vercel's Supabase integration syncs SUPABASE_SERVICE_ROLE_KEY and
// NEXT_PUBLIC_SUPABASE_* instead of this app's original names. Config
// must accept those fallbacks (first non-empty value wins) so a
// connected project works without manual key copying. Dummy values only.

const KEYS = [
  'SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
];

function withEnv(values, fn) {
  const saved = {};
  for (const key of KEYS) {
    saved[key] = process.env[key];
    if (key in values) process.env[key] = values[key];
    else delete process.env[key];
  }
  try {
    fn();
  } finally {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('primary Supabase names win over integration fallbacks', () => {
  withEnv(
    {
      SUPABASE_URL: 'https://primary.example.co',
      NEXT_PUBLIC_SUPABASE_URL: 'https://fallback.example.co',
      SUPABASE_SERVICE_KEY: 'primary-service',
      SUPABASE_SERVICE_ROLE_KEY: 'fallback-service',
      SUPABASE_ANON_KEY: 'primary-anon',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fallback-anon',
    },
    () => {
      assert.equal(
        getEnvAny(['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']),
        'https://primary.example.co',
      );
      assert.equal(
        getEnvAny(['SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']),
        'primary-service',
      );
      assert.equal(
        getEnvAny(['SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']),
        'primary-anon',
      );
    },
  );
});

test('integration names are used when primary names are unset', () => {
  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://fallback.example.co',
      SUPABASE_SERVICE_ROLE_KEY: 'fallback-service',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fallback-anon',
    },
    () => {
      assert.equal(
        getEnvAny(['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']),
        'https://fallback.example.co',
      );
      assert.equal(
        getEnvAny(['SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']),
        'fallback-service',
      );
      assert.equal(
        getEnvAny(['SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']),
        'fallback-anon',
      );
    },
  );
});

test('empty or whitespace primary values fall through to the fallback', () => {
  withEnv(
    {
      SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_URL: '  https://fallback.example.co  ',
      SUPABASE_SERVICE_KEY: '   ',
      SUPABASE_SERVICE_ROLE_KEY: 'fallback-service',
    },
    () => {
      assert.equal(
        getEnvAny(['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']),
        'https://fallback.example.co',
      );
      assert.equal(
        getEnvAny(['SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']),
        'fallback-service',
      );
    },
  );
});

test('no value anywhere returns the default', () => {
  withEnv({}, () => {
    assert.equal(getEnvAny(['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']), '');
    assert.equal(getEnvAny(['SUPABASE_URL'], 'fallback-default'), 'fallback-default');
  });
});
