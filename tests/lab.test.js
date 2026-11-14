import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LabEngine } from '../src/engine/lab.js';

describe('LabEngine A/B Welch t-test', () => {
  const lab = new LabEngine();

  test('calculates accurate mean and variance', () => {
    const data = [10, 12, 14, 16, 18];
    const stats = lab.calculateStats(data);
    assert.strictEqual(stats.mean, 14);
    assert.strictEqual(stats.variance, 10);
    assert.strictEqual(Math.round(stats.stdDev * 100) / 100, 3.16);
  });

  test('detects statistically significant improvement when latency drops distinctly (p < 0.05)', () => {
    // 15 runs before (higher latency, e.g. around 25 ms)
    const before = [25.1, 24.8, 25.4, 25.0, 24.9, 25.3, 25.2, 24.7, 25.5, 25.0, 24.8, 25.2, 25.1, 24.9, 25.3];
    // 15 runs after (lower latency, e.g. around 18 ms)
    const after = [18.2, 18.0, 18.4, 18.1, 17.9, 18.3, 18.2, 18.5, 18.0, 18.1, 18.3, 17.8, 18.2, 18.4, 18.1];

    const comparison = lab.compareBatches(before, after);
    assert.strictEqual(comparison.isSignificant, true);
    assert.ok(comparison.pValue < 0.001);
    assert.strictEqual(comparison.verdict, 'significant_gain');
    assert.ok(comparison.pctChange < 0, 'Latency change percentage must be negative (faster)');
  });

  test('detects placebo when differences are within random noise (p >= 0.05)', () => {
    // 15 runs with overlapping noise
    const before = [20.1, 20.4, 19.8, 20.2, 20.5, 19.9, 20.3, 20.1, 20.0, 20.4, 19.7, 20.2, 20.3, 20.1, 19.9];
    const after = [20.0, 20.3, 19.9, 20.1, 20.4, 20.0, 20.2, 20.3, 19.8, 20.1, 20.2, 20.0, 20.4, 19.9, 20.2];

    const comparison = lab.compareBatches(before, after);
    assert.strictEqual(comparison.isSignificant, false);
    assert.ok(comparison.pValue > 0.05);
    assert.strictEqual(comparison.verdict, 'placebo');
  });

  test('handles zero variance edge case gracefully without crashing', () => {
    const identicalA = [15, 15, 15, 15, 15];
    const identicalB = [15, 15, 15, 15, 15];

    const comparison = lab.compareBatches(identicalA, identicalB);
    assert.strictEqual(comparison.pValue, 1.0);
    assert.strictEqual(comparison.verdict, 'placebo');
  });

  test('runBenchmarkBatch runs 15 high-precision micro-iterations', async () => {
    const batch = await lab.runBenchmarkBatch(15);
    assert.strictEqual(batch.length, 15);
    for (const val of batch) {
      assert.ok(typeof val === 'number' && val > 0);
    }
  });
});
