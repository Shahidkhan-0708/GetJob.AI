import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateOutreachStats, istDayKey } from '../src/services/dashboard-stats.js';
import { resolveBaseUrl } from '../src/config/env.js';
import { cleanGeneratedDraft } from '../src/services/personalization.service.js';

// QA fixture mirroring the live contradiction: 13 sent all-time, 6 of
// them today (IST), 1 reply with no delivery webhook.
const NOW = new Date('2026-12-25T10:00:00Z'); // 15:30 IST
function fixture() {
  const rows = [];
  for (let i = 0; i < 6; i++) {
    rows.push({ status: 'Sent', delivery_status: 'Pending', sent_at: '2026-12-25T04:00:00Z' }); // 09:30 IST today
  }
  for (let i = 0; i < 6; i++) {
    rows.push({ status: 'Sent', delivery_status: 'Pending', sent_at: '2026-12-20T04:00:00Z' });
  }
  rows.push({
    status: 'Replied',
    delivery_status: 'Pending',
    sent_at: '2026-12-20T04:00:00Z',
    reply_received_at: '2026-12-21T04:00:00Z',
  });
  rows.push({ status: 'Ready', delivery_status: null, sent_at: null });
  rows.push({ status: 'Ready', delivery_status: null, sent_at: null });
  return rows;
}

test('sentToday is the IST cap window, sentTotal is all-time', () => {
  const agg = aggregateOutreachStats(fixture(), NOW);
  assert.equal(agg.sentTotal, 13);
  assert.equal(agg.sent, 13);
  assert.equal(agg.sentToday, 6);
  assert.equal(agg.ready, 2);
  assert.equal(agg.total, 15);
});

test('a reply counts as delivered even without a webhook', () => {
  const agg = aggregateOutreachStats(fixture(), NOW);
  assert.equal(agg.replied, 1);
  assert.equal(agg.delivery.delivered, 1);
  assert.ok(agg.delivery.deliveryRate > 0);
  assert.equal(agg.delivery.pending, 12);
});

test('IST day boundary: 20:00 UTC is already tomorrow in IST', () => {
  assert.equal(istDayKey('2026-12-25T20:00:00Z'), '2026-12-26');
  assert.equal(istDayKey('2026-12-25T18:29:00Z'), '2026-12-25');
  assert.equal(istDayKey('not-a-date'), null);
});

test('bounced/failed never override a reply; junk rows are ignored', () => {
  const agg = aggregateOutreachStats(
    [
      { status: 'Replied', delivery_status: 'Bounced', sent_at: '2026-12-25T04:00:00Z' },
      { status: 'Sent', delivery_status: 'Bounced', sent_at: '2026-12-25T04:00:00Z' },
      null,
      'junk',
    ],
    NOW,
  );
  assert.equal(agg.sentTotal, 2);
  assert.equal(agg.delivery.delivered, 1);
  assert.equal(agg.delivery.bounced, 1);
  assert.equal(agg.delivery.pending, 0);
});

test('production base URL can never be localhost', () => {
  assert.equal(resolveBaseUrl({ BASE_URL: 'http://localhost:5000' }, true), 'https://get-jobai.vercel.app');
  assert.equal(resolveBaseUrl({}, true), 'https://get-jobai.vercel.app');
  assert.equal(
    resolveBaseUrl({ BASE_URL: 'http://localhost:5000', VERCEL_PROJECT_PRODUCTION_URL: 'get-jobai.vercel.app' }, true),
    'https://get-jobai.vercel.app',
  );
  assert.equal(resolveBaseUrl({ BASE_URL: 'https://example.com/' }, true), 'https://example.com');
  assert.equal(resolveBaseUrl({ BASE_URL: 'http://localhost:5000' }, false), 'http://localhost:5000');
  assert.equal(resolveBaseUrl({}, false), 'http://localhost:5000');
});

test('generated draft guard removes Dr. Dr. and bracket placeholders', () => {
  assert.equal(
    cleanGeneratedDraft('Dear Dr. Dr. Rao, this [Current Semester] at [University] matters.'),
    'Dear Dr. Rao, this semester at matters.',
  );
  assert.equal(cleanGeneratedDraft('Dear Prof. Prof. Lee,'), 'Dear Prof. Lee,');
  assert.equal(cleanGeneratedDraft(null), '');
});
