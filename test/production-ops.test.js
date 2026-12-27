import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheControl } from '../src/middleware/security.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function headerFor(reqPath) {
  const headers = {};
  cacheControl({ path: reqPath }, { setHeader: (k, v) => { headers[k] = v; } }, () => {});
  return headers['Cache-Control'];
}

test('cache policy: API/auth/health never stored', () => {
  assert.equal(headerFor('/api/jobs'), 'no-store');
  assert.equal(headerFor('/auth/login'), 'no-store');
  assert.equal(headerFor('/health'), 'no-store');
});

test('cache policy: hashed assets immutable, HTML revalidates', () => {
  assert.equal(
    headerFor('/assets/index-a1b2c3d4.js'),
    'public, max-age=31536000, immutable'
  );
  assert.equal(headerFor('/index.html'), 'no-cache');
  assert.equal(headerFor('/'), 'no-cache');
});

test('Dockerfile: npm ci, non-root, healthcheck', () => {
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /npm ci --omit=dev/);
  assert.match(dockerfile, /^USER node$/m);
  assert.match(dockerfile, /HEALTHCHECK/);
  assert.match(dockerfile, /\/health/);
  assert.doesNotMatch(dockerfile, /VITE_ADMIN|ADMIN_API_KEY=/);
});

test('deployment doc covers rollback, backup, env', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/DEPLOYMENT.md'), 'utf8');
  assert.match(doc, /## Rollback/);
  assert.match(doc, /## Backups/);
  assert.match(doc, /Environment checklist/);
});
