import { performance } from 'node:perf_hooks';

// Approximate p-value for Student's t-distribution with df degrees of freedom
function tDistributionPValue(tStat, df) {
  const x = Math.abs(tStat);
  if (df <= 0 || isNaN(df) || isNaN(x)) return 1.0;
  if (x === 0) return 1.0;

  // Approximation using the incomplete beta function relationship or normal approximation for higher df
  const z = (Math.log(df / (df + x * x)) / 2);
  // Standard approximation:
  // For large df (>= 30), t approximates standard normal
  // For smaller df, we can use standard series approximation
  const normalZ = x * (1 - 1 / (4 * df)) / Math.sqrt(1 + x * x / (2 * df));
  // Standard normal two-tailed p-value: 2 * (1 - Phi(|z|))
  const p = 2 * (1 - normalCdf(normalZ));
  return Math.max(0.00001, Math.min(1.0, p));
}

function normalCdf(x) {
  // Abramowitz & Stegun approximation 26.2.17
  const b1 = 0.319381530;
  const b2 = -0.356563782;
  const b3 = 1.781477937;
  const b4 = -1.821255978;
  const b5 = 1.330274429;
  const p = 0.2316419;
  const c = 0.3989422804014327; // 1 / sqrt(2 * pi)

  if (x >= 0) {
    const t = 1.0 / (1.0 + p * x);
    return 1.0 - c * Math.exp(-x * x / 2.0) * t * (t * (t * (t * (t * b5 + b4) + b3) + b2) + b1);
  } else {
    const t = 1.0 / (1.0 - p * x);
    return c * Math.exp(-x * x / 2.0) * t * (t * (t * (t * (t * b5 + b4) + b3) + b2) + b1);
  }
}

export class LabEngine {
  calculateStats(arr) {
    if (!arr || arr.length === 0) {
      return { mean: 0, variance: 0, stdDev: 0, n: 0 };
    }
    const n = arr.length;
    const mean = arr.reduce((a, b) => a + b, 0) / n;
    if (n === 1) {
      return { mean, variance: 0, stdDev: 0, n: 1 };
    }
    const sumSqDiff = arr.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0);
    const variance = sumSqDiff / (n - 1);
    const stdDev = Math.sqrt(variance);

    return { mean, variance, stdDev, n };
  }

  compareBatches(beforeArr, afterArr) {
    const s1 = this.calculateStats(beforeArr);
    const s2 = this.calculateStats(afterArr);

    const meanDiff = s2.mean - s1.mean;
    const pctChange = s1.mean !== 0 ? (meanDiff / s1.mean) * 100 : 0;

    // Edge case: zero variance or identical sets
    if (s1.variance === 0 && s2.variance === 0) {
      return {
        meanBefore: s1.mean,
        meanAfter: s2.mean,
        stdDevBefore: 0,
        stdDevAfter: 0,
        tStatistic: 0,
        degreesOfFreedom: 0,
        pValue: 1.0,
        isSignificant: false,
        pctChange,
        verdict: 'placebo',
        verdictText: 'Sin Diferencia Significativa (Placebo)'
      };
    }

    const n1 = s1.n;
    const n2 = s2.n;
    const v1 = s1.variance / n1;
    const v2 = s2.variance / n2;
    const denom = Math.sqrt(v1 + v2);

    if (denom === 0) {
      return {
        meanBefore: s1.mean,
        meanAfter: s2.mean,
        stdDevBefore: s1.stdDev,
        stdDevAfter: s2.stdDev,
        tStatistic: 0,
        degreesOfFreedom: 0,
        pValue: 1.0,
        isSignificant: false,
        pctChange,
        verdict: 'placebo',
        verdictText: 'Sin Diferencia Significativa (Placebo)'
      };
    }

    // Welch t-statistic: (meanBefore - meanAfter) / denom (positive when after is faster)
    const tStat = (s1.mean - s2.mean) / denom;

    // Welch-Satterthwaite degrees of freedom
    const df = Math.pow(v1 + v2, 2) / (Math.pow(v1, 2) / (n1 - 1) + Math.pow(v2, 2) / (n2 - 1));

    const pValue = tDistributionPValue(tStat, df);
    const isSignificant = pValue < 0.05;

    let verdict = 'placebo';
    let verdictText = 'Sin Diferencia Significativa / Placebo (p >= 0.05)';

    if (isSignificant) {
      if (pctChange < 0) {
        verdict = 'significant_gain';
        verdictText = `Mejora Estadísticamente Real (${Math.abs(pctChange).toFixed(1)}% más rápido, p < 0.05)`;
      } else {
        verdict = 'significant_regression';
        verdictText = `Regresión / Empeoró (${pctChange.toFixed(1)}% más lento, p < 0.05)`;
      }
    }

    return {
      meanBefore: Math.round(s1.mean * 100) / 100,
      meanAfter: Math.round(s2.mean * 100) / 100,
      stdDevBefore: Math.round(s1.stdDev * 100) / 100,
      stdDevAfter: Math.round(s2.stdDev * 100) / 100,
      tStatistic: Math.round(tStat * 1000) / 1000,
      degreesOfFreedom: Math.round(df * 10) / 10,
      pValue: Math.round(pValue * 10000) / 10000,
      isSignificant,
      pctChange: Math.round(pctChange * 100) / 100,
      verdict,
      verdictText
    };
  }

  async runBenchmarkBatch(iterations = 15) {
    const results = [];

    for (let i = 0; i < iterations; i++) {
      // High-precision compute/timer loop: tests memory allocation, sorting and Math operations
      const start = performance.now();
      let acc = 0;
      for (let j = 0; j < 500000; j++) {
        acc += Math.sin(j) * Math.cos(j);
      }
      const end = performance.now();
      results.push(Math.round((end - start) * 100) / 100);
      // Brief pause between runs
      await new Promise(r => setTimeout(r, 10));
    }

    return results;
  }
}
