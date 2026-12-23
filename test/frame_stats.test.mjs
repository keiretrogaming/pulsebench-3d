import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFrameStats } from '../src/telemetry.js';
import { HEAVY_1080P, near, simulateFrames } from './helpers.mjs';

const stats = (frames, durationSec, extra = {}) => computeFrameStats(frames, { ...HEAVY_1080P, durationSec, ...extra });

test('stability is 100% when nothing throttles, whatever the shot mix', () => {
  for (const sec of [30, 60, 180]) assert.ok(near(stats(simulateFrames(sec), sec).stabilityPct, 100, 0.5), `${sec}s`);
});

test('stability reports the true 70% after a 30% throttle', () => {
  for (const sec of [60, 180]) {
    const frames = simulateFrames(sec, (t) => (t >= sec / 2 ? 0.7 : 1));
    assert.ok(near(stats(frames, sec).stabilityPct, 70, 0.7), `${sec}s gave ${stats(frames, sec).stabilityPct}`);
  }
});

test('stability is not reported for a single camera cycle', () => {
  assert.equal(stats(simulateFrames(15), 15).stabilityPct, null);
});

test('each thermal bucket covers one 15 s cycle of wall time', () => {
  const buckets = stats(simulateFrames(60, (t) => (t >= 30 ? 0.5 : 1)), 60).bucketsFps;
  assert.equal(buckets.length, 4);
  assert.ok(near(buckets[1] / buckets[2], 2, 0.05), buckets.join());
});

test('flags a run pinned at any refresh rate, including 40, 80 and 170 Hz', () => {
  for (const hz of [40, 60, 80, 120, 170]) {
    const s = stats(simulateFrames(30, () => 1, [hz, hz, hz, hz, hz]), 30, { refreshHz: hz });
    assert.equal(s.vsyncCapped, true, `${hz} Hz`);
    assert.equal(s.vsyncHz, hz);
    assert.ok(s.cappedPct > 95, `${hz} Hz cappedPct ${s.cappedPct}`);
  }
});

test('flags a run where only some shots hit the display limit', () => {
  const s = stats(simulateFrames(30, () => 1, [200, 200, 200, 200, 45], 60), 30, { refreshHz: 60 });
  assert.equal(s.vsyncCapped, true);
  assert.ok(near(s.cappedPct, 80, 4), `cappedPct ${s.cappedPct}`);
});

test('does not flag an uncapped run or its catch-up frames', () => {
  const free = stats(simulateFrames(30, () => 1, [55, 52, 58, 50, 48]), 30, { refreshHz: 120 });
  assert.equal(free.vsyncCapped, false);
  const beat = Array.from({ length: 1800 }, (_, i) => [25, 8.33, 25, 16.67][i % 4]);
  assert.equal(stats(beat, 30, { refreshHz: 120 }).vsyncCapped, false);
});

test('flags a run locked at half the refresh rate', () => {
  const s = stats(new Array(1800).fill(1000 / 60), 30, { refreshHz: 120 });
  assert.equal(s.vsyncCapped, true);
  assert.equal(s.vsyncHz, 60);
});

test('score follows average FPS and ignores a few slow frames', () => {
  const smooth = new Array(1800).fill(1000 / 60);
  const spiky = smooth.map((ms, i) => (i % 200 === 7 ? 60 : ms));
  const a = stats(smooth, 30, { refreshHz: 240 });
  const b = stats(spiky, 30, { refreshHz: 240 });
  assert.ok(near(b.score / a.score, b.avgFps / a.avgFps, 0.005));
  assert.ok(b.onePctLow < a.onePctLow * 0.6, 'lows still show the stutter');
});

test('an empty run has no score', () => {
  const s = stats([], 30);
  assert.equal(s.score, 0);
  assert.equal(s.totalFrames, 0);
});

test('no cap is claimed when the display ran faster than its idle refresh rate', () => {
  const frames = simulateFrames(30, () => 1, [110, 112, 108, 111, 109]);
  assert.equal(computeFrameStats(frames, { ...HEAVY_1080P, refreshHz: 60 }).vsyncCapped, false);
});
