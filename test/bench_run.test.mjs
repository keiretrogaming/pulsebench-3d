import test from 'node:test';
import assert from 'node:assert/strict';
import { BenchmarkRun, RunStopped } from '../src/bench_run.js';
import { TelemetryEngine } from '../src/telemetry.js';
import { fakeGl } from './helpers.mjs';

const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const nav = (batteries = [{ charging: false, level: 0.5 }]) => ({ userAgent: chrome, getBattery: async () => batteries.length > 1 ? batteries.shift() : batteries[0] });

function setup(config = {}, { frameMs = 1000 / 60, navigator = nav(), contextLost = () => false } = {}) {
  const log = [];
  const { gl } = fakeGl();
  gl.isContextLost = contextLost;
  const scene = {
    renderer: { getContext: () => gl },
    active: false,
    isContextLost: contextLost,
    setBenchmarkActive(on) { this.active = on; log.push(on ? 'lock' : 'unlock'); },
    setThermalLoad() {},
    getRenderStats: () => ({ width: 1920, height: 1080, resClamped: false, gpu: { cleanRenderer: 'Test GPU', rawRenderer: 'raw', isSoftware: false } }),
    update(dt, t, present = true) { log.push({ t, present, active: this.active }); },
    captureSnapshot: () => 'data:image/jpeg;base64,AAAA',
  };
  const cpuStats = { score: 5000, activeThreads: 4, stabilityPct: 90, intGops: 20, totalBatches: 9, usedWasm: true };
  const cpuEngine = {
    detectedCores: 8,
    stopped: 0,
    async startSession(options) { log.push({ cpuStart: options }); this.polls = 0; return { aborted: false, spawnCount: options.threadCount }; },
    getProgressState() { this.polls++; return { done: this.polls > 5, remainingSec: 1, elapsedSec: this.polls, live: {} }; },
    finishSession(window) { log.push({ cpuWindow: window }); return { ...cpuStats }; },
    stopSession() { this.stopped++; },
  };
  let clock = 0;
  const phases = new Set();
  const run = new BenchmarkRun({
    scene, cpuEngine, telemetry: new TelemetryEngine(), nav: navigator, yieldTask: () => new Promise((r) => setImmediate(r)),
    nextFrame: (resolve) => {
      phases.add(`${run.state.phase} ${run.state.pass}`);
      setImmediate(() => resolve((clock += frameMs)));
    },
    config: {
      suiteMode: 'gpu', testMode: 'uncapped', gpuWorkloadId: 'combined', socWorkloadId: 'emu_balanced', cpuWorkloadId: 'multi', tierId: 'heavy',
      resMode: '1080p', resScale: 1, durationSec: 0, passes: 3, cooldownSec: 1, cpuThreads: 4, cpuViewportMode: 'lock0', customGpuName: '', customCpuName: '', ...config,
    },
  });
  return { run, scene, cpuEngine, log, phases };
}

test('uncapped GPU run: three passes, conditions recorded, screen only used for preview', async () => {
  const { run, log, phases } = setup();
  const record = await run.execute();
  assert.equal(record.testMode, 'uncapped');
  assert.equal(record.passCount, 3);
  assert.equal(record.refreshHz, 60);
  assert.equal(record.powerSource, 'battery');
  assert.equal(record.browserName, 'Chrome');
  assert.ok(record.thumbnail);
  assert.ok(['cooldown 1', 'cooldown 2', 'cooldown 3'].every((p) => phases.has(p)), [...phases].join());
  const frames = log.filter((e) => e.t !== undefined);
  assert.equal(frames.length, 3 * (30 + 150));
  assert.ok(frames.filter((f) => f.present).length <= 30);
  assert.ok(frames.every((f) => f.active), 'render size stays locked');
  assert.equal(log.at(-1), 'unlock');
});

test('on-screen GPU run warms up every shot, then measures against the display', async () => {
  const { run, log } = setup({ testMode: 'onscreen', durationSec: 2, passes: 1 });
  const record = await run.execute();
  assert.equal(record.testMode, 'onscreen');
  assert.ok(Math.abs(record.avgFps - 60) < 0.5);
  assert.equal(record.vsyncCapped, true);
  assert.equal(record.vsyncHz, 60);
  const warm = log.filter((e) => e.t !== undefined).slice(0, 30).map((f) => Math.floor(f.t / 3));
  assert.deepEqual([...new Set(warm)], [0, 1, 2, 3, 4]);
});

test('CPU run draws nothing in Lab Lock', async () => {
  const { run, log } = setup({ suiteMode: 'cpu', passes: 1, durationSec: 1 });
  const record = await run.execute();
  assert.equal(record.suiteMode, 'cpu');
  assert.equal(record.score, 5000);
  const started = log.findIndex((e) => e.cpuStart);
  assert.equal(log.slice(started).filter((e) => e.t !== undefined).length, 0);
});

test('combined run scores the CPU over the GPU measuring window', async () => {
  const { run, log } = setup({ suiteMode: 'soc', passes: 1 });
  const record = await run.execute();
  assert.equal(record.suiteMode, 'soc');
  assert.equal(record.cpuScore, 5000);
  const [from, to] = log.find((e) => e.cpuWindow).cpuWindow;
  assert.ok(to > from && from > performance.timeOrigin);
  assert.equal(log.find((e) => e.cpuStart).cpuStart.isContention, true);
});

test('stopping works in every phase and always unlocks the scene', async () => {
  for (const wait of [0, 40]) {
    const { run, log, cpuEngine } = setup({ cooldownSec: wait ? 0 : 100, durationSec: 100 });
    const done = run.execute();
    setTimeout(() => run.stop('user'), 10 + wait);
    await assert.rejects(done, (err) => err.reason === 'user');
    assert.equal(log.at(-1), 'unlock');
    assert.ok(cpuEngine.stopped > 0);
  }
});

test('a lost WebGL context gives no result, in both test types', async () => {
  for (const testMode of ['uncapped', 'onscreen']) {
    let calls = 0;
    const { run } = setup({ testMode, durationSec: 5, passes: 1, cooldownSec: 0 }, { contextLost: () => ++calls > 60 });
    await assert.rejects(run.execute(), (err) => err.reason === 'context-lost');
  }
});

test('plugging in the charger mid-run is recorded', async () => {
  const { run } = setup({ passes: 1, cooldownSec: 0 }, { navigator: nav([{ charging: false, level: 0.5 }, { charging: true, level: 0.5 }]) });
  assert.equal((await run.execute()).powerSource, 'mixed');
});

for (const suiteMode of ['cpu', 'soc']) {
  test(`a ${suiteMode} run that measured nothing stops with a reason instead of recording a zero score`, async () => {
    const { run, cpuEngine, log } = setup({ suiteMode, passes: 1 });
    cpuEngine.finishSession = () => ({ score: 0, activeThreads: 4, stabilityPct: null, intGops: 0, totalBatches: 0, usedWasm: true });
    await assert.rejects(run.execute(), (err) => err instanceof RunStopped && err.reason === 'no-data');
    assert.equal(log.at(-1), 'unlock');
  });
}

test('time left counts the whole camera loop on a slow GPU and never sits at zero', async () => {
  const { run } = setup({ passes: 1, durationSec: 0.2, cooldownSec: 0 });
  const step = 0.004;
  const left = [];
  const update = run.scene.update.bind(run.scene);
  run.scene.update = (...args) => {
    const until = performance.now() + step * 1000;
    while (performance.now() < until);
    update(...args);
    if (run.state.phase === 'measure') left.push(run.state.remainingSec);
  };
  await run.execute();
  const middle = left[Math.floor(left.length / 2)];
  assert.ok(middle > 75 * step * 0.6, `halfway through the loop it said ${middle.toFixed(3)} s left`);
  assert.ok(left.at(-3) > 0);
});

test('a slow GPU is noticed during warm-up, and one long shader compile is not mistaken for it', async () => {
  const estimates = async (msForFrame) => {
    const { run } = setup({ passes: 1, durationSec: 0.05, cooldownSec: 0 });
    const seen = [];
    let n = 0;
    run.scene.update = () => {
      const until = performance.now() + msForFrame(n++);
      while (performance.now() < until);
      if (run.state.phase === 'warmup' && run.state.expectedFps) seen.push({ fps: run.state.expectedFps, left: run.state.remainingSec });
    };
    await run.execute();
    return seen;
  };
  const slow = await estimates(() => 8);
  assert.ok(slow.length > 15, `estimates from ${slow.length} warm-up frames`);
  assert.ok(slow[0].fps > 60 && slow[0].fps < 130, `expected about 120, got ${slow[0].fps}`);
  assert.ok(slow[0].left > 150 * 0.008, `time left ${slow[0].left}`);
  const compile = await estimates((n) => (n === 0 ? 300 : 2));
  assert.ok(compile[0].fps > 200, `compile stall read as ${compile[0].fps} FPS`);
});
