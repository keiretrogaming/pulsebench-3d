import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCpuStats } from '../src/cpu_bench.js';
import { near, perfectBatches } from './helpers.mjs';

const run = (threads, opts, extra = {}) => computeCpuStats({ batches: perfectBatches(threads, opts), activeThreads: threads, workloadId: 'multi', durationSec: 5, ...extra });

test('perfect scaling on N threads reports exactly N', () => {
  const one = run(1);
  for (const threads of [2, 4, 8, 16, 24, 32]) {
    const many = run(threads, {}, { singleCoreRefScore: one.score });
    assert.ok(near(many.mpRatio, threads, threads * 0.005), `${threads}T gave ${many.mpRatio}`);
    assert.ok(near(many.intGops / one.intGops, threads, threads * 0.005));
  }
});

test('the untimed warm lap does not lower measured throughput', () => {
  const s = run(1);
  assert.ok(near(s.intGops, 2e8 / 25 / 1e6, 0.02), `intGops ${s.intGops}`);
  assert.ok(near(s.fpGflops, 3e8 / 25 / 1e6, 0.02));
  assert.ok(near(s.simdGflops, 1.5e9 / 25 / 1e6, 0.1));
  assert.ok(near(s.cacheLatencyNs, 30, 0.1));
});

test('idle gaps between batches lower throughput and show up as duty', () => {
  const busy = run(4);
  const gappy = run(4, { gapMs: 20 });
  assert.ok(near(busy.cpuDutyPct, 100, 0.5));
  assert.ok(gappy.cpuDutyPct < 86 && gappy.cpuDutyPct > 78, `duty ${gappy.cpuDutyPct}`);
  assert.ok(gappy.intGops < busy.intGops * 0.87);
});

test('stability is 100% without throttling and matches a real 40% slowdown', () => {
  assert.ok(near(run(4, { count: 200 }).stabilityPct, 100, 0.5));
  const slow = run(4, { count: 200, slowdown: (t) => (t > 8 ? 1 / 0.6 : 1) });
  assert.ok(near(slow.stabilityPct, 60, 1.5), `stability ${slow.stabilityPct}`);
});

test('random per-batch noise does not read as throttling', () => {
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.12;
  const s = run(8, { count: 250, slowdown: () => 1 + rnd() });
  assert.ok(s.stabilityPct > 98.5, `stability ${s.stabilityPct}`);
});

test('no batches gives an empty result, not a crash', () => {
  const s = computeCpuStats({ batches: [], activeThreads: 4, workloadId: 'multi', durationSec: 5 });
  assert.equal(s.score, 0);
  assert.equal(s.stabilityPct, null);
});

test('bursts of outside cache traffic do not change latency or score', () => {
  const quiet = run(4);
  const batches = perfectBatches(4).map((b, i) => (i % 5 < 2 ? { ...b, chaseMs: b.chaseMs * 5, endMs: b.endMs } : b));
  const noisy = computeCpuStats({ batches, activeThreads: 4, workloadId: 'multi', durationSec: 5 });
  assert.ok(near(noisy.cacheLatencyNs, quiet.cacheLatencyNs, 0.5), `latency ${noisy.cacheLatencyNs}`);
  assert.ok(near(noisy.score / quiet.score, 1, 0.01), `score ${noisy.score} vs ${quiet.score}`);
});

test('latency that is slow the whole time is still reported as slow', () => {
  assert.ok(near(run(4, { latencyNs: 95 }).cacheLatencyNs, 95, 0.5));
});

/** One thread whose batches are timed with a clock that only moves in whole steps, as in Firefox and Safari. */
function coarseBatches({ tickMs, count, chaseMs, chaseHops }) {
  const read = (t) => Math.floor(t / tickMs) * tickMs;
  let t = 1000.37;
  return Array.from({ length: count }, () => {
    const marks = [0, 25.13, 50.26, 75.39, 76.09, 76.09 + chaseMs].map((ms) => read(t + ms));
    t += 76.09 + chaseMs + 0.011;
    const [startMs, intEnd, fpEnd, simdEnd, warmEnd, endMs] = marks;
    return {
      threadId: 0, startMs, endMs, intMs: intEnd - startMs, fpMs: fpEnd - intEnd, simdMs: simdEnd - fpEnd, chaseMs: endMs - warmEnd,
      intOps: 2e8, fpOps: 3e8, simdOps: 1.5e9, chaseHops,
    };
  });
}

test('a clock with 1 ms steps gives the same latency as an exact clock', () => {
  const chaseHops = 65536 * 14;
  const s = computeCpuStats({
    batches: coarseBatches({ tickMs: 1, count: 100, chaseMs: (chaseHops * 10.9) / 1e6, chaseHops }),
    activeThreads: 1, workloadId: 'single', durationSec: 10, clockTickMs: 1,
  });
  assert.ok(near(s.cacheLatencyNs, 10.9, 0.25), `latency ${s.cacheLatencyNs}`);
  assert.ok(near(s.intGops, 2e8 / 25.13 / 1e6, 0.1));
});

test('a clock with 100 ms steps still gives a usable latency', () => {
  const chaseHops = 65536 * 14;
  const s = computeCpuStats({
    batches: coarseBatches({ tickMs: 100, count: 300, chaseMs: (chaseHops * 10.9) / 1e6, chaseHops }),
    activeThreads: 1, workloadId: 'single', durationSec: 26, clockTickMs: 100,
  });
  assert.ok(near(s.cacheLatencyNs, 10.9, 2.2), `latency ${s.cacheLatencyNs}`);
});

test('blocks too short for the clock never turn into infinite speed', () => {
  const s = computeCpuStats({
    batches: perfectBatches(1).map((b) => ({ ...b, chaseMs: 0 })), activeThreads: 1, workloadId: 'single', durationSec: 5, clockTickMs: 1,
  });
  assert.equal(s.score, 0);
  assert.equal(s.cacheLatencyNs, 0);
  assert.equal(s.bvhMnodesSec, 0);
});
