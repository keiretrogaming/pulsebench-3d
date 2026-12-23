import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCompareParity, createSampleComparisonRuns, loadSavedRuns, mergeImportedRuns, sanitizeImportedRun, saveRuns } from '../src/telemetry.js';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const gpuRun = (over = {}) => ({
  id: 'run_a', suiteMode: 'gpu', testMode: 'uncapped', benchVersion: '2.0.0', workloadId: 'combined', workloadName: 'Extreme Combined',
  tierId: 'heavy', tierLabel: 'Heavy', renderWidth: 1920, renderHeight: 1080, resMode: '1080p', durationSec: 30, score: 9000, avgFps: 60,
  browserName: 'Chrome', browserMajor: 156, refreshHz: 120, powerSource: 'external', ...over,
});

test('sample runs stay marked as samples after a save and reload', () => {
  saveRuns(createSampleComparisonRuns('all'));
  const back = loadSavedRuns();
  assert.equal(back.length, 6);
  assert.ok(back.every((r) => r.isSample === true));
});

test('samples saved by v1, which lost the flag, are recognised by id', () => {
  assert.equal(sanitizeImportedRun({ id: 'demo_gpu_stock_odin3', isSample: false, score: 1 }).isSample, true);
  assert.equal(sanitizeImportedRun(gpuRun()).isSample, false);
});

test('duplicate ids collapse to one run on load', () => {
  store.set('pulsebench3d_runs_v1', JSON.stringify([gpuRun(), gpuRun(), gpuRun({ id: 'run_b' })]));
  assert.deepEqual(loadSavedRuns().map((r) => r.id), ['run_a', 'run_b']);
});

test('test conditions survive a save and reload', () => {
  const full = gpuRun({
    executionBackend: 'sandbox_1t', minFps: 31.5, maxFps: 90, batteryPct: 52, softwareGpu: true, gpuMs: 16.2, gpuBusyPct: 97.5,
    worstShotFps: 44, cappedPct: 12.5, simdGflops: 80.5, usedSimd: true, cpuDutyPct: 99.1, passSpreadPct: 1.4, stabilityPct: null,
    cacheLatency1tNs: 21.5, passResults: [{ score: 9000, avgFps: 60 }, { score: 9100, avgFps: 60.6 }],
  });
  const back = sanitizeImportedRun(JSON.parse(JSON.stringify(full)));
  for (const key of ['executionBackend', 'minFps', 'maxFps', 'benchVersion', 'testMode', 'browserName', 'browserMajor', 'refreshHz',
    'powerSource', 'batteryPct', 'softwareGpu', 'gpuMs', 'gpuBusyPct', 'worstShotFps', 'cappedPct', 'simdGflops', 'usedSimd',
    'cpuDutyPct', 'passSpreadPct', 'stabilityPct', 'cacheLatency1tNs', 'passResults']) {
    assert.deepEqual(back[key], full[key], key);
  }
});

test('imported text fields cannot carry markup-sized or non-text junk', () => {
  const r = sanitizeImportedRun(gpuRun({ browserName: { evil: 1 }, powerSource: '<img>', testMode: 'x', passResults: [{ score: 'NaN', hack: 1 }, 7] }));
  assert.equal(r.browserName, '');
  assert.equal(r.powerSource, 'unknown');
  assert.equal(r.testMode, 'onscreen');
  assert.deepEqual(r.passResults, []);
});

test('saving reports how many old runs did not fit', () => {
  const many = Array.from({ length: 40 }, (_, i) => gpuRun({ id: `run_${i}` }));
  assert.deepEqual(saveRuns(many), { ok: true, dropped: 4 });
  assert.deepEqual(saveRuns(many.slice(0, 5)), { ok: true, dropped: 0 });
});

test('saving reports failure when storage is blocked', () => {
  const real = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => { throw new Error('blocked'); };
  assert.equal(saveRuns([gpuRun()]).ok, false);
  globalThis.localStorage.setItem = real;
});

test('parity is clean only when settings and conditions both match', () => {
  const same = checkCompareParity(gpuRun(), gpuRun({ id: 'run_b' }));
  assert.equal(same.matched, true);
  assert.deepEqual(same.cautions, []);
});

test('parity warns when browser or power source differ', () => {
  const p = checkCompareParity(gpuRun(), gpuRun({ browserName: 'Firefox', browserMajor: 140, powerSource: 'battery' }));
  assert.equal(p.matched, true);
  assert.equal(p.cautions.length, 2);
  assert.match(p.cautions.join(' '), /Chrome 156 vs Firefox 140/);
});

test('refresh rate matters on-screen but not uncapped', () => {
  assert.equal(checkCompareParity(gpuRun(), gpuRun({ refreshHz: 60 })).cautions.length, 0);
  const p = checkCompareParity(gpuRun({ testMode: 'onscreen' }), gpuRun({ testMode: 'onscreen', refreshHz: 60 }));
  assert.match(p.cautions.join(' '), /120 Hz vs 60 Hz/);
});

test('different test types or scoring versions are never a match', () => {
  assert.equal(checkCompareParity(gpuRun(), gpuRun({ testMode: 'onscreen' })).matched, false);
  const old = checkCompareParity(gpuRun(), gpuRun({ benchVersion: '' }));
  assert.equal(old.matched, false);
  assert.match(old.detailText, /v2.* vs v1/);
});

test('every sample score comes from the live scoring formulas', async () => {
  const { computeCpuScore, computeGpuScore, computeSocScore } = await import('../src/scoring.js');
  for (const r of createSampleComparisonRuns('all')) {
    if (r.suiteMode === 'cpu') assert.equal(r.score, computeCpuScore(r), r.id);
    if (r.suiteMode === 'gpu') assert.equal(r.score, computeGpuScore(r), r.id);
    if (r.suiteMode === 'soc') {
      assert.equal(r.gpuScore, computeGpuScore({ ...r, workloadId: 'combined' }), r.id);
      assert.equal(r.score, computeSocScore(r.gpuScore, r.cpuScore), r.id);
    }
  }
});

test('importing never pushes out runs that are already saved', () => {
  const own = Array.from({ length: 5 }, (_, i) => gpuRun({ id: `own_${i}` }));
  const incoming = [...Array.from({ length: 40 }, (_, i) => gpuRun({ id: `imp_${i}` })), gpuRun({ id: 'own_2' }), { nonsense: true }];
  const { runs, added, skipped } = mergeImportedRuns(own, incoming);
  assert.equal(runs.length, 36);
  assert.deepEqual(runs.filter((r) => r.id.startsWith('own_')).map((r) => r.id), own.map((r) => r.id));
  assert.equal(added, 31);
  assert.equal(skipped, 9);
});

test('imported runs come first, so the newest arrival is easy to find', () => {
  const { runs } = mergeImportedRuns([gpuRun({ id: 'own' })], [gpuRun({ id: 'imp_a' }), gpuRun({ id: 'imp_b' })]);
  assert.deepEqual(runs.map((r) => r.id), ['imp_a', 'imp_b', 'own']);
});

test('when storage cannot be read, the runs in memory are kept', () => {
  const saved = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const inMemory = [gpuRun()];
  assert.equal(loadSavedRuns(inMemory), inMemory);
  assert.deepEqual(loadSavedRuns(), []);
  globalThis.localStorage = saved;
});

test('runs from two different GPUs are pointed out, even inside one laptop', () => {
  const amd = 'ANGLE (AMD, AMD Radeon 890M Graphics (0x0000150E) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const nvidia = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Laptop GPU (0x00002D59) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const p = checkCompareParity(gpuRun({ gpu: 'My laptop', gpuRaw: amd }), gpuRun({ gpu: 'My laptop', gpuRaw: nvidia }));
  assert.equal(p.matched, true);
  assert.match(p.detailText, /AMD Radeon 890M Graphics vs NVIDIA GeForce RTX 5060/);
  assert.equal(checkCompareParity(gpuRun({ gpu: 'Before', gpuRaw: amd }), gpuRun({ gpu: 'After', gpuRaw: amd })).cautions.length, 0);
});
