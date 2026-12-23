import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOP_FRAMES, computeUncappedStats, runUncappedGpu } from '../src/gpu_runner.js';
import { HEAVY_1080P, near } from './helpers.mjs';

/** A pretend GPU on a virtual clock: each frame takes `cost(frameIndex)` ms and completes in order. */
function fakeRig({ cost = () => 10, timer = true, loseAt = Infinity, disjointAt = -1, wakeAt = (dueMs) => dueMs, fenceLagMs = 0 } = {}) {
  let clock = 0;
  let gpuFree = 0;
  let submitted = 0;
  let maxInFlight = 0;
  let yields = 0;
  let pending = [];
  const poses = [];
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, QUERY_RESULT: 4, QUERY_RESULT_AVAILABLE: 5,
    getExtension: (n) => (timer && n === 'EXT_disjoint_timer_query_webgl2' ? { TIME_ELAPSED_EXT: 6, GPU_DISJOINT_EXT: 7 } : null),
    fenceSync: () => ({ done: gpuFree + fenceLagMs }),
    getSyncParameter: (s) => (clock >= s.done ? 3 : 0),
    deleteSync: () => {}, flush: () => {},
    isContextLost: () => submitted >= loseAt,
    createQuery: () => ({}),
    beginQuery: (_, q) => { q.from = submitted; },
    endQuery: () => {},
    deleteQuery: () => {},
    getParameter: (p) => p === 7 && submitted === disjointAt,
    getQueryParameter: (q, p) => (p === 5 ? true : cost(q.from) * 1e6),
  };
  const queries = [];
  const create = gl.createQuery;
  gl.createQuery = () => { const q = create(); queries.push(q); return q; };
  return {
    poses,
    maxInFlight: () => maxInFlight,
    clock: () => clock,
    yields: () => yields,
    skip: (ms) => { clock += ms; },
    options: {
      gl,
      now: () => clock,
      yieldTask: async (waitMs) => { yields++; clock = waitMs > 0 ? wakeAt(clock + waitMs) : clock + 0.5; },
      renderFrame: (tSec, present) => {
        poses.push({ tSec, present });
        clock += 0.2;
        gpuFree = Math.max(gpuFree, clock) + cost(submitted);
        submitted++;
        pending = pending.filter((d) => d > clock);
        pending.push(gpuFree);
        maxInFlight = Math.max(maxInFlight, pending.length);
      },
    },
  };
}

test('measures true throughput with no display limit', async () => {
  for (const ms of [2, 10, 33]) {
    const rig = fakeRig({ cost: () => ms });
    const r = await runUncappedGpu({ ...rig.options, durationSec: 5 });
    const s = computeUncappedStats(r, HEAVY_1080P);
    assert.ok(near(s.avgFps, 1000 / ms, (1000 / ms) * 0.02), `${ms} ms gave ${s.avgFps} FPS`);
    assert.ok(near(s.gpuMs, ms, 0.05));
    assert.ok(s.gpuBusyPct > 97);
  }
});

test('every device renders the same poses, in whole loops', async () => {
  const measured = async (ms) => {
    const rig = fakeRig({ cost: () => ms });
    const r = await runUncappedGpu({ ...rig.options, durationSec: 4 });
    return { r, poses: rig.poses.slice(-r.frames).map((p) => p.tSec) };
  };
  const fast = await measured(3);
  const slow = await measured(40);
  assert.equal(fast.r.frames % LOOP_FRAMES, 0);
  assert.equal(slow.r.frames, LOOP_FRAMES);
  assert.deepEqual(fast.poses.slice(0, LOOP_FRAMES), slow.poses);
  assert.ok(fast.poses.every((t) => t >= 0 && t < 15));
});

test('keeps the queue short so Stop stays responsive', async () => {
  const rig = fakeRig({ cost: () => 50 });
  await runUncappedGpu({ ...rig.options, durationSec: 1 });
  assert.ok(rig.maxInFlight() <= 3, `in flight: ${rig.maxInFlight()}`);
});

test('a lost WebGL context ends the run with no result', async () => {
  const rig = fakeRig({ loseAt: 200 });
  assert.deepEqual(await runUncappedGpu({ ...rig.options, durationSec: 5 }), { ok: false, reason: 'context-lost' });
});

test('stop is honoured mid-loop', async () => {
  const rig = fakeRig();
  const r = await runUncappedGpu({ ...rig.options, durationSec: 5, shouldStop: () => rig.clock() > 600 });
  assert.deepEqual(r, { ok: false, reason: 'stopped' });
});

test('works without GPU timers and says so', async () => {
  const rig = fakeRig({ timer: false });
  const s = computeUncappedStats(await runUncappedGpu({ ...rig.options, durationSec: 3 }), HEAVY_1080P);
  assert.ok(near(s.avgFps, 100, 2));
  assert.equal(s.gpuMs, null);
  assert.equal(s.gpuBusyPct, null);
});

test('GPU timings from an interrupted clock are thrown away', async () => {
  const rig = fakeRig({ disjointAt: 100 });
  const r = await runUncappedGpu({ ...rig.options, durationSec: 3 });
  assert.ok(r.gpuSamples.length < r.frames);
  assert.ok(near(computeUncappedStats(r, HEAVY_1080P).gpuMs, 10, 0.05));
});

test('reports throttling and the slowest shot', async () => {
  const warm = 30;
  const rig = fakeRig({ cost: (i) => ((i - warm) % LOOP_FRAMES >= 120 ? 20 : 5) * (i - warm >= LOOP_FRAMES * 4 ? 1.25 : 1) });
  const s = computeUncappedStats(await runUncappedGpu({ ...rig.options, durationSec: 9.5 }), HEAVY_1080P);
  assert.ok(near(s.stabilityPct, 80, 2.5), `stability ${s.stabilityPct}`);
  assert.ok(s.worstShotFps < 51 && s.worstShotFps > 39, `slowest shot ${s.worstShotFps}`);
});

test('a page that freezes during the measurement gives no result', async () => {
  const rig = fakeRig({ cost: () => 10 });
  const { yieldTask } = rig.options;
  let calls = 0;
  const frozen = await runUncappedGpu({ ...rig.options, durationSec: 5, yieldTask: async () => { await yieldTask(); if (++calls === 3000) rig.skip(5000); } });
  assert.deepEqual(frozen, { ok: false, reason: 'stalled' });
});

test('a very slow GPU is slow, not frozen', async () => {
  const rig = fakeRig({ cost: () => 2900 });
  const r = await runUncappedGpu({ ...rig.options, durationSec: 5, yieldTask: async () => rig.skip(40) });
  assert.equal(r.ok, true);
});

test('waiting for slow frames sleeps instead of keeping a CPU core busy, at the same measured speed', async () => {
  const rig = fakeRig({ cost: () => 33 });
  const r = await runUncappedGpu({ ...rig.options, durationSec: 5 });
  const s = computeUncappedStats(r, HEAVY_1080P);
  assert.ok(near(s.avgFps, 1000 / 33, 0.4), `${s.avgFps} FPS`);
  assert.ok(rig.yields() / (r.frames + 30) < 14, `${rig.yields() / (r.frames + 30)} wake-ups per frame`);
});

test('without GPU timers the chart is not a sawtooth of shown and hidden frames', async () => {
  const rig = fakeRig({ timer: false, cost: (i) => (i % 15 === 0 ? 40 : 12) });
  const r = await runUncappedGpu({ ...rig.options, durationSec: 5 });
  const s = computeUncappedStats(r, HEAVY_1080P);
  assert.equal(s.gpuMs, null);
  const line = s.timelineMs.slice(1, -1);
  assert.ok(Math.max(...line) / Math.min(...line) < 1.15, `chart runs from ${Math.min(...line)} to ${Math.max(...line)} ms`);
  assert.ok(near(line.reduce((a, b) => a + b, 0) / line.length, (40 + 14 * 12) / 15, 0.8));
});

test('timers that fire late, as on battery, do not leave the GPU without work', async () => {
  // Firefox reports finished frames about 5 ms late, and Windows timers on battery only fire every 15.6 ms.
  const onBattery = { fenceLagMs: 5, wakeAt: (dueMs) => Math.ceil(dueMs / 15.625) * 15.625 };
  for (const scale of [0.4, 0.7, 1, 1.5]) {
    const cost = (i) => [20, 17, 10, 14, 17][Math.floor((i % LOOP_FRAMES) / 30)] * scale;
    const rig = fakeRig({ cost, ...onBattery });
    const r = await runUncappedGpu({ ...rig.options, durationSec: 5 });
    const s = computeUncappedStats(r, HEAVY_1080P);
    const trueFps = 1000 / (15.6 * scale);
    assert.ok(near(s.avgFps, trueFps, trueFps * 0.015), `${s.avgFps} FPS instead of ${trueFps.toFixed(1)}`);
  }
});

test('one long hiccup does not stop the CPU from resting for the rest of the run', async () => {
  let sleeps = 0;
  const rig = fakeRig({ cost: () => 33, wakeAt: (dueMs) => (++sleeps === 3 ? dueMs + 900 : dueMs) });
  const r = await runUncappedGpu({ ...rig.options, durationSec: 15 });
  assert.ok(rig.yields() / (r.frames + 30) < 30, `${rig.yields() / (r.frames + 30)} wake-ups per frame`);
});
