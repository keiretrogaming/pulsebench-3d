import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker as NodeWorker } from 'node:worker_threads';
import { CpuBenchmarkEngine } from '../src/cpu_bench.js';

/** Browser-style Worker on real threads. Only Data-URI workers start, as in a sandboxed frame. */
class DataUriWorker {
  constructor(url) {
    if (url.startsWith('blob:')) {
      queueMicrotask(() => this.onerror?.(new Error('blocked')));
      return;
    }
    const source = decodeURIComponent(url.slice(url.indexOf(',') + 1));
    const shim = `const { parentPort } = require('node:worker_threads');
      if (${DataUriWorker.clockStepMs || 0}) { const exact = performance.now.bind(performance); performance.now = () => Math.floor(exact() / ${DataUriWorker.clockStepMs}) * ${DataUriWorker.clockStepMs}; }
      const self = { postMessage: (m) => parentPort.postMessage(m), set onmessage(f) { parentPort.on('message', (data) => f({ data })); } };`;
    this.thread = new NodeWorker(shim + source, { eval: true });
    this.thread.on('message', (data) => this.onmessage?.({ data }));
    this.thread.on('error', (err) => this.onerror?.(err));
  }
  postMessage(message) { this.thread?.postMessage(message); }
  terminate() { this.thread?.terminate(); }
}

async function runSession(options) {
  const engine = new CpuBenchmarkEngine();
  const started = await engine.startSession(options);
  let state;
  do {
    await new Promise((r) => setTimeout(r, 30));
    state = engine.getProgressState();
  } while (!state.done);
  return { started, state, stats: engine.finishSession() };
}

test('suite runs one thread, then all threads, and keeps both results', async () => {
  globalThis.Worker = DataUriWorker;
  const { started, state, stats } = await runSession({ workloadId: 'suite', threadCount: 4, durationSec: 7 });
  delete globalThis.Worker;
  assert.equal(started.spawnCount, 4);
  assert.equal(stats.executionBackend, 'workers_wasm');
  assert.equal(stats.usedSimd, true);
  assert.equal(stats.activeThreads, 4);
  assert.ok(stats.perThreadGops.every((g) => g > 0), 'all four threads worked');
  assert.ok(stats.mpRatio > 1.8 && stats.mpRatio < 4.6, `scaling ${stats.mpRatio}`);
  assert.ok(stats.cpuDutyPct > 97, `duty ${stats.cpuDutyPct}`);
  assert.ok(stats.cacheLatency1tNs > 2 && stats.cacheLatencyNs > 2);
  assert.match(state.live.phaseLabel, /PHASE 2\/2 · 4T WASM/);
});

test('with workers blocked, one main-thread kernel runs and is labelled as such', async () => {
  const { started, stats } = await runSession({ workloadId: 'multi', threadCount: 4, durationSec: 2 });
  assert.equal(started.spawnCount, 1);
  assert.equal(stats.executionBackend, 'sandbox_1t');
  assert.equal(stats.sandboxSingleThread, true);
  assert.equal(stats.activeThreads, 1);
  assert.ok(stats.score > 0);
});

test('a combined test scores only batches inside the GPU measuring window', async () => {
  const engine = new CpuBenchmarkEngine();
  await engine.startSession({ threadCount: 1, durationSec: 60, isContention: true });
  await new Promise((r) => setTimeout(r, 1500));
  const { batches } = engine.session;
  const from = batches[2].startMs;
  const to = batches[5].endMs;
  assert.equal(engine.finishSession([from, to]).totalBatches, 4);
});

test('stopping during startup leaves nothing running', async () => {
  const engine = new CpuBenchmarkEngine();
  const starting = engine.startSession({ workloadId: 'multi', threadCount: 2, durationSec: 5 });
  engine.stopSession(true);
  assert.deepEqual(await starting, { aborted: true });
  assert.equal(engine.getProgressState(), null);
});

test('live stability looks at the whole run, not just the last few batches', async () => {
  const engine = new CpuBenchmarkEngine();
  await engine.startSession({ workloadId: 'soak', threadCount: 1, durationSec: 60 });
  engine._terminateWorkers();
  const s = engine.session;
  const batch = (startMs, gops) => ({ threadId: 0, startMs, endMs: startMs + 100, intMs: 25, fpMs: 25, simdMs: 25, chaseMs: 20, intOps: gops * 25e6, fpOps: 1e8, simdOps: 1e8, chaseHops: 1e5 });
  let live;
  for (let i = 0; i < 40; i++) {
    s.batches = Array.from({ length: 5 }, (_, k) => batch(1000 + i * 500 + k * 100, i < 20 ? 10 : 6));
    s.lastLiveMs = 0;
    live = engine.getProgressState().live;
  }
  engine.stopSession(true);
  assert.ok(Math.abs(live.stabilityPct - 60) < 2, `stability ${live.stabilityPct}`);
});

test('a privacy browser with a 100 ms clock gets sensible batches and a finite score', async () => {
  globalThis.Worker = DataUriWorker;
  DataUriWorker.clockStepMs = 100;
  const { stats } = await runSession({ workloadId: 'single', threadCount: 1, durationSec: 4 });
  delete DataUriWorker.clockStepMs;
  delete globalThis.Worker;
  assert.ok(Number.isFinite(stats.score) && stats.score > 0, `score ${stats.score}`);
  assert.ok(stats.totalBatches >= 12, `only ${stats.totalBatches} batches in 4 s`);
  assert.ok(stats.cacheLatencyNs > 1 && stats.cacheLatencyNs < 200, `latency ${stats.cacheLatencyNs}`);
});

test('a device that sleeps during a CPU test is reported as frozen', () => {
  const engine = new CpuBenchmarkEngine();
  const batch = (startMs, endMs) => ({ type: 'batch', threadId: 0, startMs, endMs, intMs: 25, fpMs: 25, simdMs: 25, chaseMs: 20, intOps: 1e8, fpOps: 1e8, simdOps: 1e8, chaseHops: 1e6 });
  const start = () => { engine.session = { active: true, workloadId: 'multi', spawnCount: 1, durationSec: 60, startMs: performance.timeOrigin + performance.now(), multiStartMs: 0, batches: [], liveGops: [], lastLiveMs: Infinity, clockTickMs: 0.1, lastBatchEndMs: [], stalled: false }; };
  start();
  engine._handleBatch(batch(1000, 1100));
  engine._handleBatch(batch(1100, 1900));
  assert.equal(engine.getProgressState().stalled, false);
  engine._handleBatch(batch(1900, 5200));
  assert.equal(engine.getProgressState().stalled, true);
  start();
  engine._handleBatch(batch(1000, 1100));
  engine._handleBatch(batch(6000, 6100));
  assert.equal(engine.getProgressState().stalled, true);
});

test('the phase label is right from the first moment, before any batch has finished', async () => {
  const engine = new CpuBenchmarkEngine();
  await engine.startSession({ workloadId: 'single', threadCount: 1, durationSec: 5, isContention: false });
  const { live } = engine.getProgressState();
  engine.finishSession();
  assert.match(live.phaseLabel, /^1T WEBASSEMBLY$|SANDBOX/);
  assert.notEqual(live.shortOverlayLabel, 'READY');
});
