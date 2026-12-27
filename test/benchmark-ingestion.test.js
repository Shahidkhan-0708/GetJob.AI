import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  percentile,
  summarizeLatencies,
  findDoubleClaims,
  benchmarkJobRows,
  JOB_COUNT,
} from '../scripts/benchmark_ingestion.mjs';

describe('benchmark percentile', () => {
  test('nearest-rank P50/P95 on 1..100', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(percentile(values, 50), 50);
    assert.equal(percentile(values, 95), 95);
  });

  test('unsorted input and empty sample', () => {
    assert.equal(percentile([30, 10, 20], 50), 20);
    assert.equal(percentile([], 95), null);
  });

  test('summarizeLatencies shape', () => {
    const summary = summarizeLatencies([10, 20, 30, 40]);
    assert.equal(summary.count, 4);
    assert.equal(summary.p50_ms, 20);
    assert.equal(summary.max_ms, 40);
  });
});

describe('benchmark double-claim detection', () => {
  test('unique claims report no doubles', () => {
    assert.deepEqual(findDoubleClaims(['a', 'b', 'c']), []);
  });

  test('repeated ids are reported once', () => {
    assert.deepEqual(findDoubleClaims(['a', 'b', 'a', 'a', 'c']), ['a']);
  });
});

describe('benchmark dedupe rows', () => {
  test('50 rows, deterministic hashes, all unique', () => {
    const rows = benchmarkJobRows('user-1', 'run-x');
    assert.equal(rows.length, JOB_COUNT);
    const hashes = new Set(rows.map((row) => row.content_hash));
    assert.equal(hashes.size, JOB_COUNT);
    // Same run id regenerates identical hashes — the second upsert pass
    // in the live benchmark therefore collides on every row.
    const again = benchmarkJobRows('user-1', 'run-x');
    assert.deepEqual(
      again.map((row) => row.content_hash),
      rows.map((row) => row.content_hash),
    );
  });
});
