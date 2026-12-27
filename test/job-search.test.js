import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, stubExternalResearch } from './helpers/test-server.mjs';

// ---------------------------------------------------------------------------
// Job Search API tests — run the real Express app in-process against an
// in-memory fake Supabase + fake auth (test/helpers/). Previously these
// required a live backend and a real Supabase project (signup/login with
// throwaway accounts) and were skipped whenever either was unavailable,
// so RBAC and CRUD behavior was never verified in CI.
// Users: owner (role=owner, all modules) and operator (outreach only).
// ---------------------------------------------------------------------------

const OWNER_TOKEN = 'owner-test-token';
const OPERATOR_TOKEN = 'operator-test-token';

let server;
let BASE;
let restoreFetch;

before(async () => {
  restoreFetch = stubExternalResearch();
  server = await startTestServer({
    seed: {
      user_profiles: [
        {
          id: 'profile-owner', user_id: 'owner-1', role: 'owner',
          enabled_modules: ['outreach', 'job_search'], active_workspace: 'job_search',
        },
        {
          id: 'profile-operator', user_id: 'operator-1', role: 'college_operator',
          enabled_modules: ['outreach'], active_workspace: 'outreach',
        },
      ],
    },
    usersByToken: {
      [OWNER_TOKEN]: { id: 'owner-1', email: 'owner@test.com', role: 'authenticated' },
      [OPERATOR_TOKEN]: { id: 'operator-1', email: 'operator@test.com', role: 'authenticated' },
    },
  });
  BASE = server.base;
});

after(async () => {
  restoreFetch();
  await server.close();
});

async function authedFetch(path, token, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function firstJobId() {
  const { body } = await authedFetch('/api/jobs', OWNER_TOKEN);
  assert.ok(body.jobs.length >= 1, 'expected a job created by the earlier test');
  return body.jobs[0].id;
}

// ===========================================================================
// RBAC enforcement — operator should be blocked from job_search routes
// ===========================================================================

test('RBAC: operator blocked from GET /api/jobs', async () => {
  const { status, body } = await authedFetch('/api/jobs', OPERATOR_TOKEN);
  assert.equal(status, 403);
  assert.equal(body.error, 'Forbidden');
  assert.match(body.message, /job_search/);
});

test('RBAC: operator blocked from POST /api/jobs', async () => {
  const { status, body } = await authedFetch('/api/jobs', OPERATOR_TOKEN, {
    method: 'POST',
    body: JSON.stringify({ title: 'Blocked', company: 'Test' }),
  });
  assert.equal(status, 403);
  assert.match(body.message, /job_search/);
});

test('RBAC: operator blocked from GET /api/applications', async () => {
  const { status } = await authedFetch('/api/applications', OPERATOR_TOKEN);
  assert.equal(status, 403);
});

test('RBAC: operator blocked from GET /api/recruiter-outreach', async () => {
  const { status } = await authedFetch('/api/recruiter-outreach', OPERATOR_TOKEN);
  assert.equal(status, 403);
});

test('RBAC: operator blocked from GET /api/job-stats', async () => {
  const { status } = await authedFetch('/api/job-stats', OPERATOR_TOKEN);
  assert.equal(status, 403);
});

test('RBAC: operator blocked from GET /api/follow-ups', async () => {
  const { status } = await authedFetch('/api/follow-ups', OPERATOR_TOKEN);
  assert.equal(status, 403);
});

test('RBAC: no auth → 401 on job search routes', async () => {
  const res = await fetch(`${BASE}/api/jobs`);
  assert.equal(res.status, 401);
});

// ===========================================================================
// Job Discovery CRUD (owner has job_search access)
// ===========================================================================

test('POST /api/jobs — creates a job', async () => {
  const { status, body } = await authedFetch('/api/jobs', OWNER_TOKEN, {
    method: 'POST',
    body: JSON.stringify({
      title: 'Test Engineer',
      company: 'TestCorp',
      location: 'Remote',
      description: 'Build things',
      source: 'LinkedIn',
    }),
  });
  assert.equal(status, 201);
  assert.equal(body.success, true);
  assert.equal(body.job.title, 'Test Engineer');
  assert.equal(body.job.company, 'TestCorp');
  assert.equal(body.job.status, 'discovered');
  assert.ok(body.job.id);
  assert.ok(body.job.content_hash, 'idempotent ingestion hash must be stored');
});

test('GET /api/jobs — lists jobs for the authenticated user', async () => {
  const { status, body } = await authedFetch('/api/jobs', OWNER_TOKEN);
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.jobs));
  assert.ok(body.jobs.length >= 1, 'expected at least 1 job');
  assert.equal(body.jobs[0].title, 'Test Engineer');
});

test('PATCH /api/jobs/:id — updates job status', async () => {
  const jobId = await firstJobId();
  const { status, body } = await authedFetch(`/api/jobs/${jobId}`, OWNER_TOKEN, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'researching' }),
  });
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(body.job.status, 'researching');
});

test('POST /api/jobs — rejects missing required fields', async () => {
  const { status, body } = await authedFetch('/api/jobs', OWNER_TOKEN, {
    method: 'POST',
    body: JSON.stringify({ title: 'No Company' }),
  });
  assert.equal(status, 400);
  assert.match(body.error, /Title and company are required/);
});

// ===========================================================================
// Job Research (Wikipedia/DDG stubbed — see stubExternalResearch)
// ===========================================================================

test('POST /api/jobs/:id/research — fetches company research', async () => {
  const jobId = await firstJobId();
  const { status, body } = await authedFetch(`/api/jobs/${jobId}/research`, OWNER_TOKEN, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.facts));
  assert.ok(body.facts.length >= 1, 'expected facts from stubbed research sources');
  assert.ok(body.job.notes !== undefined, 'job notes should be updated');
  assert.match(body.job.notes, /TestCorp/);
});

// ===========================================================================
// Resumes
// ===========================================================================

test('POST /api/resumes/upload — uploads a text resume', async () => {
  const formData = new FormData();
  const blob = new Blob(['John Doe\nSoftware Engineer\nSkills: JavaScript, React'], { type: 'text/plain' });
  formData.append('resume', blob, 'test-resume.txt');

  const res = await fetch(`${BASE}/api/resumes/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${OWNER_TOKEN}` },
    body: formData,
  });
  const body = await res.json();
  assert.equal(res.status, 201);
  assert.equal(body.success, true);
  assert.equal(body.resume.filename, 'test-resume.txt');
  assert.ok(body.resume.id);
});

test('GET /api/resumes — lists uploaded resumes', async () => {
  const { status, body } = await authedFetch('/api/resumes', OWNER_TOKEN);
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.resumes));
  assert.ok(body.resumes.length >= 1, 'expected at least 1 resume');
});

// ===========================================================================
// Recruiter Outreach
// ===========================================================================

test('POST /api/recruiter-outreach — creates outreach record', async () => {
  const { status, body } = await authedFetch('/api/recruiter-outreach', OWNER_TOKEN, {
    method: 'POST',
    body: JSON.stringify({
      recruiter_name: 'Jane Smith',
      recruiter_email: 'jane@testcorp.com',
      company: 'TestCorp',
    }),
  });
  assert.equal(status, 201);
  assert.equal(body.success, true);
  assert.equal(body.outreach.recruiter_name, 'Jane Smith');
  assert.equal(body.outreach.status, 'draft');
});

test('GET /api/recruiter-outreach — lists outreach records', async () => {
  const { status, body } = await authedFetch('/api/recruiter-outreach', OWNER_TOKEN);
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.outreach));
  assert.ok(body.outreach.length >= 1);
});

test('POST /api/recruiter-outreach — rejects missing required fields', async () => {
  const { status, body } = await authedFetch('/api/recruiter-outreach', OWNER_TOKEN, {
    method: 'POST',
    body: JSON.stringify({ company: 'No Name' }),
  });
  assert.equal(status, 400);
  assert.match(body.error, /Recruiter name and email are required/);
});

// ===========================================================================
// Follow-ups
// ===========================================================================

test('GET /api/follow-ups — returns an array', async () => {
  const { status, body } = await authedFetch('/api/follow-ups', OWNER_TOKEN);
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.followUps));
});

// ===========================================================================
// Job Stats & Timeline
// ===========================================================================

test('GET /api/job-stats — returns aggregate stats', async () => {
  const { status, body } = await authedFetch('/api/job-stats', OWNER_TOKEN);
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(typeof body.stats.totalJobs, 'number');
  assert.ok(body.stats.totalJobs >= 1);
  assert.equal(typeof body.stats.totalApplications, 'number');
  assert.equal(typeof body.stats.interviews, 'number');
  assert.equal(typeof body.stats.offers, 'number');
  assert.equal(body.stats.recruiterOutreach, 1);
  assert.ok(body.stats.byStatus);
});

test('GET /api/job-timeline — returns timeline events', async () => {
  const { status, body } = await authedFetch('/api/job-timeline', OWNER_TOKEN);
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.events));
  assert.ok(body.events.length >= 1, 'expected at least 1 timeline event');
  assert.ok(body.events[0].type);
  assert.ok(body.events[0].date);
  assert.ok(body.events[0].title);
});

// ===========================================================================
// Cleanup
// ===========================================================================

test('DELETE /api/jobs/:id — cleans up test jobs', async () => {
  const { body: list } = await authedFetch('/api/jobs', OWNER_TOKEN);
  for (const job of list.jobs || []) {
    await authedFetch(`/api/jobs/${job.id}`, OWNER_TOKEN, { method: 'DELETE' });
  }
  const { body: after } = await authedFetch('/api/jobs', OWNER_TOKEN);
  assert.equal(after.jobs.length, 0);
});
