import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeConditions, formatMetric, getCompareRows, getRunMetrics, getRunNotices, isPresetTooHeavy } from '../src/metrics.js';
import { BENCH_VERSION } from '../src/version.js';
import { TelemetryEngine } from '../src/telemetry.js';

const gpu = (over = {}) => ({ suiteMode: 'gpu', testMode: 'uncapped', score: 10000, avgFps: 50, gpuMs: 19.6, gpuBusyPct: 98, worstShotFps: 44, stabilityPct: 99.2, passResults: [], ...over });
const labels = (run) => getRunMetrics(run).map((m) => m.key);

test('each test type shows only what it really measures', () => {
  assert.ok(labels(gpu()).includes('gpuMs'));
  assert.ok(!labels(gpu()).includes('onePctLow'), 'uncapped runs have no frame pacing');
  assert.ok(labels(gpu({ testMode: 'onscreen' })).includes('onePctLow'));
  assert.ok(!labels(gpu({ testMode: 'onscreen' })).includes('gpuMs'));
});

test('unknown values read n/a instead of a made-up 100% or 0', () => {
  const m = getRunMetrics(gpu({ stabilityPct: null, gpuMs: null }));
  assert.equal(formatMetric(m.find((x) => x.key === 'stabilityPct')), 'n/a');
  assert.equal(formatMetric(m.find((x) => x.key === 'gpuMs')), 'n/a');
});

test('the CPU suite shows one-thread and loaded latency separately', () => {
  const run = { suiteMode: 'cpu', singleScore: 1000, multiScore: 9000, mpRatio: 9, intGops: 60, cacheLatency1tNs: 21, cacheLatencyNs: 88, activeThreads: 24 };
  const text = Object.fromEntries(getRunMetrics(run).map((m) => [m.key, formatMetric(m)]));
  assert.equal(text.cacheLatency1tNs, '21.0 ns');
  assert.equal(text.cacheLatencyNs, '88.0 ns');
});

test('compare rows carry a verdict and add efficiency only when both runs have watts', () => {
  const rows = getCompareRows(gpu(), gpu({ avgFps: 70, score: 14000 }));
  assert.equal(rows.find((r) => r.key === 'avgFps').judged.verdict, 'better');
  assert.ok(!rows.some((r) => r.key === 'fpsPerWatt'));
  const withWatts = getCompareRows(gpu({ watts: 20 }), gpu({ watts: 10 }));
  const eff = withWatts.find((r) => r.key === 'fpsPerWatt');
  assert.equal(eff.b, 5);
  assert.equal(eff.judged.verdict, 'better');
});

test('conditions line names version, browser, power and passes', () => {
  const line = describeConditions(gpu({ benchVersion: '2.0.0', browserName: 'Chrome', browserMajor: 156, powerSource: 'battery', batteryPct: 52, passCount: 3, passSpreadPct: 1.2 }));
  assert.equal(line, 'v2.0.0 · Chrome 156 · Battery 52% · 3 passes, spread 1.2%');
  assert.equal(describeConditions({ suiteMode: 'gpu' }), 'v1 · Unknown browser');
});

test('app version matches package.json', () => {
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version, BENCH_VERSION);
});

test('an on-screen run records its conditions and real display cap', () => {
  const t = new TelemetryEngine();
  t.startBenchmark({
    workloadId: 'combined', tierId: 'heavy', durationSec: 1, renderWidth: 1920, renderHeight: 1080, resMode: '1080p', resScale: 1,
    gpu: { cleanRenderer: 'Test GPU', rawRenderer: 'raw', isSoftware: false }, environment: { benchVersion: BENCH_VERSION, refreshHz: 60, powerSource: 'battery' },
  }, 0);
  let now = 0;
  let state;
  do { now += 1000 / 60; state = t.recordBenchmarkFrame(now, 1000 / 60); } while (!state.done);
  assert.ok(Math.abs(t.getLiveMetrics().avgFps - 60) < 0.1);
  const run = t.finishBenchmark('');
  assert.equal(run.testMode, 'onscreen');
  assert.equal(run.benchVersion, BENCH_VERSION);
  assert.equal(run.powerSource, 'battery');
  assert.equal(run.vsyncCapped, true);
  assert.equal(run.vsyncHz, 60);
});

test('a clean run has no warnings, and each problem gets exactly one', () => {
  assert.deepEqual(getRunNotices(gpu({ passSpreadPct: 1 })), []);
  const only = (over, pattern) => {
    const notices = getRunNotices(gpu(over));
    assert.equal(notices.length, 1, JSON.stringify(notices));
    assert.match(notices[0], pattern);
  };
  only({ gpuBusyPct: 61 }, /61%/);
  only({ gpuMs: null, gpuBusyPct: null }, /GPU time/);
  only({ passSpreadPct: 9.4 }, /9\.4%/);
  only({ powerSource: 'mixed' }, /charger/i);
  only({ softwareGpu: true, gpuBusyPct: null, gpuMs: null }, /software/i);
  assert.match(getRunNotices({ suiteMode: 'cpu', sandboxSingleThread: true })[0], /one thread/);
});

test('runs from another scoring version compare only on numbers that kept their meaning', () => {
  const v1 = gpu({ benchVersion: '', testMode: 'onscreen', onePctLow: 40 });
  const v2 = gpu({ benchVersion: '2.0.0', testMode: 'onscreen', onePctLow: 41 });
  const keys = getCompareRows(v1, v2).map((r) => r.key);
  assert.ok(keys.includes('avgFps') && keys.includes('onePctLow'));
  assert.ok(!keys.includes('score') && !keys.includes('stabilityPct'));
});

test('an uneven CPU result names fast and slow cores as a likely cause', () => {
  assert.match(getRunNotices({ suiteMode: 'cpu', passSpreadPct: 22 })[0], /22\.0%.*fast and slow cores/);
  assert.doesNotMatch(getRunNotices(gpu({ passSpreadPct: 22 }))[0], /cores/);
});

test('a very slow run suggests a lighter preset, unless it already is the lightest', () => {
  assert.equal(isPresetTooHeavy({ avgFps: 6, tierId: 'heavy' }), true);
  assert.equal(isPresetTooHeavy({ avgFps: 6, tierId: 'lite' }), false);
  assert.equal(isPresetTooHeavy({ avgFps: 40, tierId: 'heavy' }), false);
  assert.equal(isPresetTooHeavy({ avgFps: 0, tierId: 'heavy' }), false);
  assert.match(getRunNotices(gpu({ avgFps: 6, tierId: 'heavy', passSpreadPct: 1 }))[0], /lighter preset/);
  assert.deepEqual(getRunNotices({ suiteMode: 'cpu', tierId: 'lock0', avgFps: 0 }), []);
});

test('example runs are described as examples', () => {
  assert.equal(describeConditions({ suiteMode: 'gpu', isSample: true, benchVersion: '2.0.0', browserName: '', passCount: 1 }), 'v2.0.0 · Made-up example');
  assert.equal(describeConditions({ suiteMode: 'gpu', browserName: 'Unknown', browserMajor: 0 }), 'v1 · Unknown browser');
});
