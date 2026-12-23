import test from 'node:test';
import assert from 'node:assert/strict';
import { CPU_REFERENCE, GPU_REFERENCE_POINTS, computeCpuScore, computeGpuScore, computeSocScore, referenceFrameMs } from '../src/scoring.js';
import { near } from './helpers.mjs';

const RES = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];

test('the reference GPU scores the same at every preset and resolution', () => {
  for (const workloadId of ['silicon', 'shader', 'combined', 'soak']) {
    for (const tierId of ['lite', 'standard', 'heavy', 'extreme']) {
      for (const [renderWidth, renderHeight] of RES) {
        const avgFps = 1000 / referenceFrameMs(workloadId, tierId, renderWidth * renderHeight);
        const score = computeGpuScore({ avgFps, workloadId, tierId, renderWidth, renderHeight });
        assert.ok(near(score, GPU_REFERENCE_POINTS, 1), `${workloadId}/${tierId}/${renderHeight}: ${score}`);
      }
    }
  }
});

test('reference cost is the measured time at each fixed resolution, and stays positive and rising at every other size', () => {
  assert.equal(referenceFrameMs('combined', 'heavy', 1920 * 1080), 16.2);
  assert.equal(referenceFrameMs('shader', 'extreme', 3840 * 2160), 367.16);
  for (const workloadId of ['silicon', 'shader', 'combined']) {
    for (const tierId of ['lite', 'standard', 'heavy', 'extreme']) {
      let previous = 0;
      for (let px = 4e4; px < 4e7; px *= 1.15) {
        const ms = referenceFrameMs(workloadId, tierId, px);
        assert.ok(ms > previous, `${workloadId}/${tierId} at ${Math.round(px)} px: ${ms} after ${previous}`);
        previous = ms;
      }
    }
  }
});

test('GPU score doubles when FPS doubles', () => {
  const base = { workloadId: 'combined', tierId: 'heavy', renderWidth: 1920, renderHeight: 1080 };
  assert.ok(near(computeGpuScore({ ...base, avgFps: 120 }) / computeGpuScore({ ...base, avgFps: 60 }), 2, 0.001));
});

test('heavier presets and resolutions cost the reference more time', () => {
  const at = (tier, px) => referenceFrameMs('combined', tier, px);
  assert.ok(at('lite', 2e6) < at('standard', 2e6) && at('standard', 2e6) < at('heavy', 2e6) && at('heavy', 2e6) < at('extreme', 2e6));
  assert.ok(at('heavy', 1e6) < at('heavy', 8e6));
});

test('one reference thread scores 1000 and N perfect threads score N times that', () => {
  const one = { ...CPU_REFERENCE.rates };
  assert.equal(computeCpuScore(one), 1000);
  const eight = Object.fromEntries(Object.entries(one).map(([k, v]) => [k, v * 8]));
  assert.equal(computeCpuScore(eight), 8000);
});

test('CPU score still works without SIMD, and is zero without data', () => {
  assert.equal(computeCpuScore({ ...CPU_REFERENCE.rates, simdGflops: 0 }), 1000);
  assert.equal(computeCpuScore({ intGops: 0, fpGflops: 0, bvhMnodesSec: 0 }), 0);
});

test('SoC score needs both halves and weighs them equally', () => {
  assert.equal(computeSocScore(10000, 2500), 5000);
  assert.equal(computeSocScore(10000, 0), 0);
  assert.equal(computeSocScore(20000, 2500), computeSocScore(10000, 5000));
});
