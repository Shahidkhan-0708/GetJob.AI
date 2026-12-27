import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const route = fs.readFileSync(path.join(root, 'src/routes/job-search.routes.js'), 'utf8');
const applyDirect = route.slice(
  route.indexOf("'/jobs/:id/apply-direct'"),
  route.indexOf("'/jobs/:id/apply-live'")
);

test('apply-direct upserts on (user_id, job_id) instead of check-then-insert', () => {
  assert.match(applyDirect, /\.upsert\(/);
  assert.match(applyDirect, /onConflict: 'user_id,job_id'/);
  assert.doesNotMatch(applyDirect, /existingApp/);
});

test('migration creates the unique index the upsert relies on', () => {
  const migration = fs.readFileSync(
    path.join(root, 'db/migrations/20240101001400_applications_unique_user_job.sql'),
    'utf8'
  );
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_user_job_unique/);
  assert.match(migration, /ON applications \(user_id, job_id\)/);
});
