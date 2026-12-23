import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregatePasses, judgeDelta } from '../src/passes.js';
import { near, seededNormal } from './helpers.mjs';

const pass = (score, avgFps, over = {}) => ({ id: `p${score}`, suiteMode: 'gpu', score, avgFps, stabilityPct: 99, timelineMs: [score], ...over });

test('three passes report the middle value of every metric and the chart of the middle pass', () => {
  const run = aggregatePasses([pass(9000, 60, { gpuBusyPct: 99 }), pass(9900, 66, { gpuBusyPct: 97 }), pass(9300, 62, { gpuBusyPct: 90 })]);
  assert.equal(run.score, 9300);
  assert.equal(run.avgFps, 62);
  assert.equal(run.gpuBusyPct, 97);
  assert.deepEqual(run.timelineMs, [9300]);
  assert.equal(run.passCount, 3);
  assert.deepEqual(run.passResults.map((p) => p.score), [9000, 9900, 9300]);
  assert.ok(near(run.passSpreadPct, (900 / 9300) * 100, 0.06));
});

test('a single pass has no spread to report', () => {
  const run = aggregatePasses([pass(9000, 60)]);
  assert.equal(run.passCount, 1);
  assert.equal(run.passSpreadPct, null);
});

test('a small gap between overlapping passes is noise', () => {
  const a = aggregatePasses([pass(9000, 60), pass(9200, 61), pass(9400, 62)]);
  const b = aggregatePasses([pass(9100, 60.5), pass(9300, 61.7), pass(9500, 62.6)]);
  assert.equal(judgeDelta(a, b, 'avgFps', true).verdict, 'noise');
});

test('a large gap is better or worse, following the metric direction', () => {
  const a = aggregatePasses([pass(9000, 60, { gpuMs: 16 }), pass(9010, 60.1, { gpuMs: 16.1 }), pass(9020, 60.2, { gpuMs: 16 })]);
  const b = aggregatePasses([pass(9900, 66, { gpuMs: 14 }), pass(9910, 66.1, { gpuMs: 14 }), pass(9920, 66.2, { gpuMs: 14.1 })]);
  assert.equal(judgeDelta(a, b, 'avgFps', true).verdict, 'better');
  assert.equal(judgeDelta(b, a, 'avgFps', true).verdict, 'worse');
  assert.equal(judgeDelta(a, b, 'gpuMs', false).verdict, 'better');
});

test('single passes get a cautious default margin, wider for 0.1% lows', () => {
  const a = aggregatePasses([pass(9000, 60, { pointOnePctLow: 20 })]);
  const b = aggregatePasses([pass(9200, 61.5, { pointOnePctLow: 25 })]);
  assert.equal(judgeDelta(a, b, 'avgFps', true).verdict, 'noise');
  assert.equal(judgeDelta(a, b, 'pointOnePctLow', true).verdict, 'noise');
});

test('missing values give no verdict', () => {
  const a = aggregatePasses([pass(1, 1, { stabilityPct: null })]);
  assert.equal(judgeDelta(a, a, 'stabilityPct', true), null);
});

test('one unlucky single-core reading does not become the result, and scaling still matches the two scores', () => {
  const cpu = (multiScore, singleScore) => ({ suiteMode: 'cpu', score: multiScore, multiScore, singleScore, mpRatio: Number((multiScore / singleScore).toFixed(2)), cacheLatency1tNs: 1e4 / singleScore });
  const run = aggregatePasses([cpu(10200, 600), cpu(10400, 400), cpu(10600, 610)]);
  assert.equal(run.singleScore, 600);
  assert.equal(run.mpRatio, Number((10400 / 600).toFixed(2)));
  assert.ok(near(run.cacheLatency1tNs, 1e4 / 600, 0.01));
  assert.equal(run.passResults.filter((p) => p.cacheLatency1tNs > 0).length, 3);
});

test('a combined score always equals the GPU and CPU scores shown next to it', () => {
  const soc = (gpuScore, cpuScore) => ({ suiteMode: 'soc', gpuScore, cpuScore, score: Math.round(Math.sqrt(gpuScore * cpuScore)) });
  const run = aggregatePasses([soc(9000, 5000), soc(8000, 6000), soc(10000, 4000)]);
  assert.equal(run.gpuScore, 9000);
  assert.equal(run.cpuScore, 5000);
  assert.equal(run.score, Math.round(Math.sqrt(9000 * 5000)));
});

/** Share of comparisons called better or worse between devices whose true speeds differ by `gapPct`. */
function calledDifferent(passes, noisePct, gapPct) {
  const normal = seededNormal(7);
  const device = (speed) => aggregatePasses(Array.from({ length: passes }, () => pass(speed * (1 + (normal() * noisePct) / 100), 60)));
  let called = 0;
  for (let i = 0; i < 4000; i++) called += judgeDelta(device(10000), device(10000 * (1 + gapPct / 100)), 'score', true).verdict !== 'noise' ? 1 : 0;
  return (called / 4000) * 100;
}

test('identical devices are almost never called different', () => {
  for (const passes of [3, 5]) {
    for (const noise of [0.3, 0.6, 1, 2, 3]) {
      const wrong = calledDifferent(passes, noise, 0);
      assert.ok(wrong <= 1.5, `${passes} passes with ${noise}% noise: ${wrong}% wrong`);
    }
  }
  assert.ok(calledDifferent(1, 2, 0) <= 1.5, `single pass: ${calledDifferent(1, 2, 0)}% wrong`);
});

test('a real 10% gap is still found when passes are steady', () => {
  assert.ok(calledDifferent(3, 1, 10) >= 95, `3 passes found ${calledDifferent(3, 1, 10)}%`);
  assert.ok(calledDifferent(5, 1, 10) >= 99, `5 passes found ${calledDifferent(5, 1, 10)}%`);
});

test('steady passes cannot rule out drift between two runs, so very small gaps stay noise', () => {
  const a = aggregatePasses([pass(10000, 60), pass(10001, 60), pass(10002, 60)]);
  const b = aggregatePasses([pass(10250, 61.5), pass(10251, 61.5), pass(10252, 61.5)]);
  assert.equal(judgeDelta(a, b, 'score', true).verdict, 'noise');
});
