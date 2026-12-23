import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameAccumulator, computeFrameStats, estimateRefreshHz } from '../src/frame_stats.js';
import { HEAVY_1080P, near, simulateFrames } from './helpers.mjs';

test('live stats agree with the full calculation', () => {
  let elapsed = 0;
  const frames = simulateFrames(60, (t) => (t > 30 ? 0.8 : 1))
    .map((ms, i) => ms + (i % 97 === 0 ? 21 : (i % 5) * 0.2))
    .filter((ms) => (elapsed += ms) <= 60000);
  const live = new FrameAccumulator();
  frames.forEach((ms) => live.push(ms));
  const full = computeFrameStats(frames, { ...HEAVY_1080P, durationSec: 60 });
  const snap = live.snapshot();
  assert.ok(near(snap.avgFps, full.avgFps, 0.11));
  assert.ok(near(snap.jitterMs, full.jitterMs, 0.02));
  assert.ok(near(snap.onePctLow, full.onePctLow, full.onePctLow * 0.01));
  assert.ok(near(snap.pointOnePctLow, full.pointOnePctLow, full.pointOnePctLow * 0.02));
  assert.ok(near(snap.stabilityPct, full.stabilityPct, 1));
});

test('live snapshot cost does not grow with run length', () => {
  const cost = (n) => {
    const acc = new FrameAccumulator();
    for (let i = 0; i < n; i++) acc.push(8 + (i % 7));
    for (let i = 0; i < 200; i++) acc.snapshot();
    const t = performance.now();
    for (let i = 0; i < 400; i++) acc.snapshot();
    return (performance.now() - t) / 400;
  };
  cost(1000);
  const long = cost(72000);
  assert.ok(long < 0.5, `10 min at 120 Hz costs ${long.toFixed(3)} ms per update`);
});

test('refresh rate is measured from idle animation frames', () => {
  for (const hz of [40, 60, 90, 120, 144, 165]) {
    const deltas = Array.from({ length: 90 }, (_, i) => (i % 30 === 11 ? 2 : 1) * (1000 / hz) + (i % 2 ? 0.05 : -0.05));
    assert.equal(estimateRefreshHz(deltas), hz);
  }
});

test('refresh rate survives 1 ms timer rounding', () => {
  let t = 0;
  const stamps = Array.from({ length: 91 }, () => Math.round((t += 1000 / 60)));
  assert.equal(estimateRefreshHz(stamps.slice(1).map((v, i) => v - stamps[i])), 60);
});

test('too few samples gives no refresh rate', () => {
  assert.equal(estimateRefreshHz([16.7, 16.7]), 0);
});
