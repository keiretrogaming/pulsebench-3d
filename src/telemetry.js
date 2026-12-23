import { LOAD_TIERS, RESOLUTION_MODES, WORKLOADS } from './scene.js';
import { CPU_WORKLOADS, SOC_WORKLOADS } from './cpu_bench.js';
import { cleanGpuName } from './environment.js';
import { FrameAccumulator, computeFrameStats } from './frame_stats.js';
import { sameScoring, versionLabel } from './metrics.js';
import { PASS_KEYS, aggregatePasses } from './passes.js';
import { computeCpuScore, computeGpuScore, computeSocScore } from './scoring.js';
import { BENCH_VERSION } from './version.js';

export { computeFrameStats };

export const STORAGE_KEY = 'pulsebench3d_runs_v1';
export const MAX_SAVED_RUNS = 36;
export const LAB_LOCK_LABEL = 'Lab Lock (0 WebGL draws)';

export function getRunSuiteMode(run) {
  if (!run) return 'gpu';
  if (run.suiteMode === 'cpu' || run.suiteMode === 'soc') return run.suiteMode;
  return 'gpu';
}

export function formatRunResolutionTag(run, compact = false) {
  if (!run) return '';
  if (getRunSuiteMode(run) === 'cpu') {
    const t = run.activeThreads || 1;
    const engineTag = run.usedWasm === false ? 'JS32' : 'WASM';
    const lock = run.viewportMode === 'live15' ? 'Live 15FPS' : 'Lab Lock';
    return compact ? `${t}T ${engineTag} · ${lock}` : `${t}-Thread ${engineTag} (${lock})`;
  }
  const w = run.renderWidth || 1920;
  const h = run.renderHeight || 1080;
  const mode = run.resMode && RESOLUTION_MODES[run.resMode] ? RESOLUTION_MODES[run.resMode] : null;
  if (mode && mode.locked) {
    const clampTag = run.resClamped ? ' Clamped' : '';
    return compact ? `${mode.label}${clampTag} · ${w}×${h}` : `${mode.label}${clampTag ? ' (Clamped)' : ''} (${w}×${h})`;
  }
  const pct = Math.round((run.resScale || 1) * 100);
  if (run.resMode === 'native') {
    return compact ? `Native ${pct}% · ${w}×${h}` : `Native ${pct}% (${w}×${h})`;
  }
  return compact ? `${w}×${h}` : `${w}×${h} (${pct}%)`;
}

const TEST_MODE_NAMES = { uncapped: 'Uncapped', onscreen: 'On-screen' };
const browserLabel = (run) => (run.browserName ? `${run.browserName} ${run.browserMajor || ''}`.trim() : 'unknown browser');
const POWER_NAMES = { battery: 'battery', external: 'charger', mixed: 'charger changed mid-run', unknown: 'unknown power' };

/**
 * Checks whether two runs can be compared. `matched` means identical work and scoring. `cautions` lists test
 * conditions that differ and could explain a gap on their own.
 */
/** The chip the browser reported, because the name shown can be edited. */
const gpuModel = (run) => (run.gpuRaw ? cleanGpuName(run.gpuRaw).name : run.gpu || 'Unknown GPU');

export function checkCompareParity(runA, runB) {
  if (!runA || !runB) return { matched: true, cautions: [], badgeText: '', detailText: '' };
  const modeA = getRunSuiteMode(runA);
  const modeB = getRunSuiteMode(runB);
  if (modeA !== modeB) {
    return {
      matched: false,
      crossMode: true,
      cautions: [],
      badgeText: 'SUITE MODES DIFFER',
      detailText: `${modeA.toUpperCase()} run vs ${modeB.toUpperCase()} run`,
    };
  }

  const diffs = [];
  const compare = (list, a, b, format = String) => {
    if (a !== b) list.push(`${format(a)} vs ${format(b)}`);
  };
  if (!sameScoring(runA, runB)) diffs.push(`Scoring ${versionLabel(runA)} vs ${versionLabel(runB)}`);
  if ((runA.workloadId || runA.workloadName) !== (runB.workloadId || runB.workloadName)) {
    diffs.push(`${runA.workloadName} vs ${runB.workloadName}`);
  }
  compare(diffs, runA.durationSec || 30, runB.durationSec || 30, (v) => `${v}s`);
  if (modeA !== 'gpu') {
    compare(diffs, runA.activeThreads || 1, runB.activeThreads || 1, (v) => `${v}T`);
    compare(diffs, runA.usedWasm !== false, runB.usedWasm !== false, (v) => (v ? 'WASM' : 'JS32'));
    compare(diffs, Boolean(runA.usedSimd), Boolean(runB.usedSimd), (v) => (v ? 'SIMD' : 'no SIMD'));
  }
  if (modeA === 'cpu') {
    compare(diffs, runA.viewportMode || 'lock0', runB.viewportMode || 'lock0', (v) => (v === 'live15' ? 'Live 3D' : 'Lab Lock'));
  } else {
    compare(diffs, runA.testMode || 'onscreen', runB.testMode || 'onscreen', (v) => TEST_MODE_NAMES[v]);
    if ((runA.tierId || runA.tierLabel) !== (runB.tierId || runB.tierLabel)) diffs.push(`${runA.tierLabel} vs ${runB.tierLabel}`);
    if (runA.renderWidth !== runB.renderWidth || runA.renderHeight !== runB.renderHeight) {
      diffs.push(`${formatRunResolutionTag(runA, true)} vs ${formatRunResolutionTag(runB, true)}`);
    }
  }
  const vsyncWarning = modeA !== 'cpu' && Boolean(runA.vsyncCapped || runB.vsyncCapped);
  if (diffs.length > 0) {
    return { matched: false, vsyncWarning, cautions: [], badgeText: 'SETTINGS DIFFER', detailText: diffs.join(' · ') };
  }

  const cautions = [];
  if (runA.isSample || runB.isSample) cautions.push('Includes made-up sample data');
  compare(cautions, browserLabel(runA), browserLabel(runB));
  compare(cautions, runA.powerSource || 'unknown', runB.powerSource || 'unknown', (v) => POWER_NAMES[v]);
  if (modeA !== 'cpu') {
    compare(cautions, gpuModel(runA), gpuModel(runB));
    compare(cautions, Boolean(runA.softwareGpu), Boolean(runB.softwareGpu), (v) => (v ? 'software GPU' : 'hardware GPU'));
    if ((runA.testMode || 'onscreen') === 'onscreen') {
      compare(cautions, runA.refreshHz || 0, runB.refreshHz || 0, (v) => (v ? `${v} Hz` : 'unknown Hz'));
    }
  }
  if (vsyncWarning) cautions.push(`FPS held back by the display (~${runA.vsyncHz || runB.vsyncHz} Hz)`);
  const setup = [runA.workloadName, modeA === 'cpu' ? '' : runA.tierLabel, formatRunResolutionTag(runA, true), `${runA.durationSec || 30}s`];
  return {
    matched: true,
    vsyncWarning,
    cautions,
    badgeText: cautions.length > 0 ? 'SETTINGS MATCH · CONDITIONS DIFFER' : 'SETTINGS & CONDITIONS MATCH',
    detailText: [...cautions, setup.filter(Boolean).join(' · ')].join(' · '),
  };
}

const newRunId = () => `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

/**
 * Builds a standalone CPU run record from worker statistics
 */
export function createCpuRunRecord({
  cpuStats,
  workloadId,
  durationSec,
  detectedCores,
  viewportMode = 'lock0',
  gpu,
  customChipName = '',
  thumbnailDataUrl = '',
  environment = {},
}) {
  const wInfo = CPU_WORKLOADS[workloadId] || CPU_WORKLOADS.multi;
  const cleanCustom = customChipName && customChipName.trim();
  const usedWasm = cpuStats.usedWasm !== false;
  const engineShort = usedWasm ? 'WASM' : 'JS32';
  const defaultChip =
    gpu && !gpu.isMasked && !gpu.isSoftware
      ? `${detectedCores}-Thread SoC (${gpu.cleanRenderer})`
      : `${detectedCores}-Thread ${usedWasm ? 'WebAssembly' : 'JavaScript'} CPU`;
  const displayChip = cleanCustom || defaultChip;
  const tierLabel = viewportMode === 'live15' ? 'Live 3D (15 FPS)' : LAB_LOCK_LABEL;

  return {
    ...environment,
    id: newRunId(),
    suiteMode: 'cpu',
    label: `${displayChip} · CPU ${wInfo.name} (${cpuStats.activeThreads}T ${engineShort})`,
    notes: '',
    watts: null,
    timestamp: new Date().toISOString(),
    gpu: displayChip,
    gpuRaw: gpu ? gpu.rawRenderer : '',
    gpuMasked: Boolean(gpu && gpu.isMasked && !cleanCustom),
    workloadId: wInfo.id,
    workloadName: wInfo.name,
    tierId: viewportMode,
    tierLabel,
    viewportMode,
    detectedCores,
    activeThreads: cpuStats.activeThreads,
    usedWasm,
    executionBackend: cpuStats.executionBackend || (usedWasm ? 'workers_wasm' : 'workers_js'),
    durationSec,
    renderWidth: 0,
    renderHeight: 0,
    resMode: 'wasm',
    resLabel: `${cpuStats.activeThreads}T ${engineShort}`,
    resLocked: viewportMode === 'lock0',
    resScale: 1.0,
    thumbnail: thumbnailDataUrl,
    totalFrames: cpuStats.totalBatches,
    ...cpuStats,
  };
}

/** Builds a run record for simultaneous CPU + GPU load. Stability is the weaker half, so one side cannot hide the other. */
export function createSocRunRecord({ gpuRun, cpuStats, socWorkloadId }) {
  const socInfo = SOC_WORKLOADS[socWorkloadId] || SOC_WORKLOADS.emu_balanced;
  const stabilities = [gpuRun.stabilityPct, cpuStats.stabilityPct].filter(Number.isFinite);
  return {
    ...gpuRun,
    suiteMode: 'soc',
    workloadId: socInfo.id,
    workloadName: socInfo.name,
    label: `${gpuRun.gpu} · SoC ${socInfo.name} (${gpuRun.resLabel})`,
    activeThreads: cpuStats.activeThreads,
    usedWasm: cpuStats.usedWasm !== false,
    usedSimd: Boolean(cpuStats.usedSimd),
    executionBackend: cpuStats.executionBackend,
    sandboxSingleThread: Boolean(cpuStats.sandboxSingleThread),
    gpuScore: gpuRun.score,
    cpuScore: cpuStats.score,
    intGops: cpuStats.intGops,
    fpGflops: cpuStats.fpGflops,
    simdGflops: cpuStats.simdGflops,
    totalGops: cpuStats.totalGops,
    cacheLatencyNs: cpuStats.cacheLatencyNs,
    bvhMnodesSec: cpuStats.bvhMnodesSec,
    cpuDutyPct: cpuStats.cpuDutyPct,
    bucketsGops: cpuStats.bucketsGops,
    timelineGops: cpuStats.timelineGops,
    perThreadGops: cpuStats.perThreadGops,
    stabilityPct: stabilities.length > 0 ? Math.min(...stabilities) : null,
    score: computeSocScore(gpuRun.score, cpuStats.score),
  };
}

/** Builds a GPU run record from either test type. */
export function createGpuRunRecord({ setup, stats, testMode, thumbnail = '' }) {
  const wInfo = WORKLOADS[setup.workloadId] || WORKLOADS.combined;
  const tInfo = LOAD_TIERS[setup.tierId] || LOAD_TIERS.standard;
  const rMode = RESOLUTION_MODES[setup.resMode] || RESOLUTION_MODES['1080p'];
  const customName = (setup.customGpuName || '').trim();
  const displayGpu = customName || setup.gpu.cleanRenderer;
  const resLabel = setup.resClamped ? `${rMode.label} (Clamped ${setup.renderWidth}×${setup.renderHeight})` : rMode.label;
  return {
    ...setup.environment,
    id: newRunId(),
    suiteMode: 'gpu',
    testMode,
    label: `${displayGpu} · ${wInfo.name} (${resLabel})`,
    notes: '',
    watts: null,
    timestamp: new Date().toISOString(),
    gpu: displayGpu,
    gpuRaw: setup.gpu.rawRenderer,
    gpuMasked: Boolean(setup.gpu.isMasked && !customName),
    softwareGpu: Boolean(setup.gpu.isSoftware),
    workloadId: setup.workloadId,
    workloadName: wInfo.name,
    tierId: setup.tierId,
    tierLabel: tInfo.label,
    durationSec: setup.durationSec,
    renderWidth: setup.renderWidth,
    renderHeight: setup.renderHeight,
    resMode: rMode.id,
    resLabel,
    resClamped: Boolean(setup.resClamped),
    resLocked: Boolean(rMode.locked && !setup.resClamped),
    resScale: setup.resScale,
    thumbnail,
    ...stats,
  };
}

/** Records the on-screen test and keeps the last frames for the live graph. */
export class TelemetryEngine {
  constructor() {
    this.ringCapacity = 160;
    this.ring = new Float64Array(this.ringCapacity);
    this.ringHead = 0;
    this.ringCount = 0;
    this.session = null;
  }

  pushGraphFrame(ms) {
    if (ms <= 0 || ms > 8000) return;
    this.ring[this.ringHead] = ms;
    this.ringHead = (this.ringHead + 1) % this.ringCapacity;
    if (this.ringCount < this.ringCapacity) this.ringCount++;
  }

  clearGraph() {
    this.ringHead = 0;
    this.ringCount = 0;
  }

  getRingOrdered() {
    const out = new Float64Array(this.ringCount);
    const start = (this.ringHead - this.ringCount + this.ringCapacity) % this.ringCapacity;
    for (let i = 0; i < this.ringCount; i++) {
      out[i] = this.ring[(start + i) % this.ringCapacity];
    }
    return out;
  }

  getLiveMetrics() {
    const s = this.session;
    const live = s.live.snapshot();
    return { ...live, score: computeGpuScore({ ...s.setup, avgFps: live.avgFps }) };
  }

  /** Live metrics for the display, refreshed four times a second so they never cost measurable frame time. */
  getLiveMetricsThrottled(nowMs) {
    const s = this.session;
    if (!s.liveSnapshot || nowMs - s.liveSnapshotMs >= 250) {
      s.liveSnapshotMs = nowMs;
      s.liveSnapshot = this.getLiveMetrics();
    }
    return s.liveSnapshot;
  }

  startBenchmark(setup, nowMs = performance.now()) {
    this.session = {
      setup,
      startPerfMs: nowMs,
      warmupMs: 650,
      warmupCleared: false,
      measureStartMs: 0,
      samples: [],
      live: new FrameAccumulator(),
      done: false,
    };
  }

  recordBenchmarkFrame(nowPerfMs, dtMs) {
    const s = this.session;
    if (!s || s.done) return null;
    this.pushGraphFrame(dtMs);
    const durationMs = s.setup.durationSec * 1000;

    if (!s.warmupCleared) {
      const leftMs = s.warmupMs - (nowPerfMs - s.startPerfMs);
      // The frame that crosses the end of warm-up is dropped, so shader compilation never reaches the first sample.
      if (leftMs <= 0) {
        s.warmupCleared = true;
        s.measureStartMs = nowPerfMs;
      }
      return { progress: 0, elapsedSec: 0, remainingSec: (durationMs + Math.max(0, leftMs)) / 1000, inWarmup: leftMs > 0, interrupted: false, done: false };
    }

    const interrupted = dtMs > 2500;
    if (!interrupted && dtMs > 0.2) {
      s.samples.push(dtMs);
      s.live.push(dtMs);
    }
    const elapsedMs = nowPerfMs - s.measureStartMs;
    s.done = elapsedMs >= durationMs;
    return {
      progress: Math.min(1, elapsedMs / durationMs),
      elapsedSec: elapsedMs / 1000,
      remainingSec: Math.max(0, (durationMs - elapsedMs) / 1000),
      inWarmup: false,
      interrupted,
      done: s.done,
    };
  }

  finishBenchmark(thumbnail = '') {
    const s = this.session;
    if (!s) return null;
    this.session = null;
    const { setup } = s;
    const stats = computeFrameStats(s.samples, { ...setup, refreshHz: setup.environment?.refreshHz });
    return createGpuRunRecord({ setup, stats, testMode: 'onscreen', thumbnail });
  }

  abortBenchmark() {
    this.session = null;
  }
}

/**
 * Validates and sanitizes an untrusted JSON run object (mitigates XSS, remote image beacons, and NaN/TypeErrors).
 */
export function sanitizeImportedRun(raw, fallbackIdx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const score = Number(raw.score);
  if (!Number.isFinite(score) || score < 0) return null;

  const num = (v, def = 0, min = 0, max = 1e9) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const str = (v, def = '', maxLen = 140) => (typeof v === 'string' ? v.trim().slice(0, maxLen) : def);
  const optional = (v, max) => (Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : null);
  const numArr = (arr, maxItems = 240) =>
    Array.isArray(arr)
      ? arr
          .slice(0, maxItems)
          .map((x) => Number(x))
          .filter((x) => Number.isFinite(x) && x >= 0)
      : [];

  const cleanId = str(raw.id, '', 64).replace(/[^a-zA-Z0-9_-]/g, '');
  const id = cleanId || `imp_${Date.now()}_${fallbackIdx}`;
  const suiteMode = raw.suiteMode === 'cpu' || raw.suiteMode === 'soc' ? raw.suiteMode : 'gpu';
  const gpu = str(raw.gpu, 'Imported Hardware', 90) || 'Imported Hardware';
  const workloadName =
    str(raw.workloadName, suiteMode === 'cpu' ? 'Multi-Core' : suiteMode === 'soc' ? 'Balanced (4T+GPU)' : 'Extreme Combined', 64) ||
    'Benchmark';
  const tierLabel = str(raw.tierLabel, suiteMode === 'cpu' ? LAB_LOCK_LABEL : 'Standard', 48) || 'Standard';
  const wattsRaw = raw.watts !== null && raw.watts !== undefined && raw.watts !== '' ? Number(raw.watts) : null;
  const watts = wattsRaw !== null && Number.isFinite(wattsRaw) && wattsRaw > 0 && wattsRaw <= 2000 ? wattsRaw : null;

  const thumbRaw = typeof raw.thumbnail === 'string' ? raw.thumbnail : '';
  const thumbnail =
    thumbRaw.length <= 900000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(thumbRaw) ? thumbRaw : '';

  const parsedDate = raw.timestamp ? Date.parse(String(raw.timestamp)) : NaN;
  const timestamp = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : new Date().toISOString();

  return {
    id,
    suiteMode,
    // v1 dropped the sample flag when it saved, so its samples can only be recognised by id.
    isSample: raw.isSample === true || /^demo_(gpu|cpu|soc)_/.test(id),
    benchVersion: str(raw.benchVersion, '', 12),
    testMode: suiteMode === 'cpu' ? '' : raw.testMode === 'uncapped' ? 'uncapped' : 'onscreen',
    browserName: str(raw.browserName, '', 24),
    browserMajor: Math.round(num(raw.browserMajor, 0, 0, 9999)),
    refreshHz: Math.round(num(raw.refreshHz, 0, 0, 1000)),
    powerSource: ['battery', 'external', 'mixed'].includes(raw.powerSource) ? raw.powerSource : 'unknown',
    batteryPct: optional(raw.batteryPct, 100),
    softwareGpu: Boolean(raw.softwareGpu),
    passCount: Math.round(num(raw.passCount, 0, 0, 20)),
    passSpreadPct: optional(raw.passSpreadPct, 1000),
    passResults: Array.isArray(raw.passResults)
      ? raw.passResults
          .slice(0, 20)
          .map((p) => Object.fromEntries(PASS_KEYS.filter((key) => p && Number.isFinite(p[key])).map((key) => [key, p[key]])))
          .filter((p) => Object.keys(p).length > 0)
      : [],
    label: str(raw.label, `${gpu} · ${workloadName}`, 120) || `${gpu} · ${workloadName}`,
    notes: str(raw.notes, '', 140),
    watts,
    timestamp,
    gpu,
    gpuRaw: str(raw.gpuRaw, '', 140),
    gpuMasked: Boolean(raw.gpuMasked),
    workloadId: str(raw.workloadId, suiteMode === 'cpu' ? 'multi' : suiteMode === 'soc' ? 'emu_balanced' : 'combined', 36),
    workloadName,
    tierId: str(raw.tierId, suiteMode === 'cpu' ? 'lock0' : 'standard', 32),
    tierLabel,
    viewportMode: raw.viewportMode === 'live15' ? 'live15' : 'lock0',
    detectedCores: Math.round(num(raw.detectedCores, 4, 1, 256)),
    activeThreads: Math.round(num(raw.activeThreads, suiteMode === 'cpu' ? 4 : 4, 1, 256)),
    usedWasm: raw.usedWasm !== false,
    usedSimd: Boolean(raw.usedSimd),
    executionBackend: str(raw.executionBackend, '', 24),
    sandboxSingleThread: Boolean(raw.sandboxSingleThread),
    durationSec: Math.round(num(raw.durationSec, 30, 5, 3600)),
    renderWidth: Math.round(num(raw.renderWidth, suiteMode === 'cpu' ? 0 : 1920, 0, 16384)),
    renderHeight: Math.round(num(raw.renderHeight, suiteMode === 'cpu' ? 0 : 1080, 0, 16384)),
    resMode: str(raw.resMode, suiteMode === 'cpu' ? 'wasm' : '1080p', 24),
    resLabel: str(raw.resLabel, suiteMode === 'cpu' ? 'WASM' : '1080p', 48),
    resClamped: Boolean(raw.resClamped),
    resLocked: Boolean(raw.resLocked),
    resScale: num(raw.resScale, 1.0, 0.25, 4.0),
    totalFrames: Math.round(num(raw.totalFrames, 0, 0, 1e8)),
    avgMs: num(raw.avgMs, 0, 0, 10000),
    medianMs: num(raw.medianMs, 0, 0, 10000),
    avgFps: suiteMode === 'cpu' ? 0 : num(raw.avgFps, 0, 0, 10000),
    onePctLow: suiteMode === 'cpu' ? 0 : num(raw.onePctLow, 0, 0, 10000),
    pointOnePctLow: suiteMode === 'cpu' ? 0 : num(raw.pointOnePctLow, 0, 0, 10000),
    jitterMs: suiteMode === 'cpu' ? 0 : num(raw.jitterMs, 0, 0, 5000),
    stutterPct: suiteMode === 'cpu' ? 0 : num(raw.stutterPct, 0, 0, 100),
    minFps: num(raw.minFps, 0, 0, 10000),
    maxFps: num(raw.maxFps, 0, 0, 10000),
    gpuMs: optional(raw.gpuMs, 60000),
    gpuBusyPct: optional(raw.gpuBusyPct, 100),
    worstShotFps: num(raw.worstShotFps, 0, 0, 10000),
    stabilityPct: optional(raw.stabilityPct, 100),
    cappedPct: num(raw.cappedPct, 0, 0, 100),
    vsyncCapped: Boolean(raw.vsyncCapped),
    vsyncHz: Math.round(num(raw.vsyncHz, 0, 0, 1000)),
    singleScore: Math.round(num(raw.singleScore, 0, 0, 1e8)),
    multiScore: Math.round(num(raw.multiScore, 0, 0, 1e8)),
    mpRatio: num(raw.mpRatio, 0, 0, 256),
    gpuScore: Math.round(num(raw.gpuScore, 0, 0, 1e8)),
    cpuScore: Math.round(num(raw.cpuScore, 0, 0, 1e8)),
    intGops: num(raw.intGops, 0, 0, 1e6),
    fpGflops: num(raw.fpGflops, 0, 0, 1e6),
    totalGops: num(raw.totalGops, 0, 0, 1e6),
    simdGflops: num(raw.simdGflops, 0, 0, 1e6),
    cacheLatencyNs: num(raw.cacheLatencyNs, 0, 0, 1e6),
    cacheLatency1tNs: num(raw.cacheLatency1tNs, 0, 0, 1e6),
    cpuDutyPct: optional(raw.cpuDutyPct, 100),
    bvhMnodesSec: num(raw.bvhMnodesSec, 0, 0, 1e6),
    score: Math.round(score),
    timelineMs: numArr(raw.timelineMs, 240),
    bucketsFps: numArr(raw.bucketsFps, 64),
    bucketsGops: numArr(raw.bucketsGops, 64),
    timelineGops: numArr(raw.timelineGops, 240),
    perThreadGops: numArr(raw.perThreadGops, 128),
    thumbnail,
  };
}

/** Returns `fallback` when this browser does not let the page read its storage. */
export function loadSavedRuns(fallback = []) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const byId = new Map();
    for (const run of parsed.map((item, idx) => sanitizeImportedRun(item, idx))) {
      if (run && !byId.has(run.id)) byId.set(run.id, run);
    }
    return [...byId.values()];
  } catch {
    return fallback;
  }
}

/** Adds imported runs to the library. Runs the user already has always stay, so some imports may not fit. */
export function mergeImportedRuns(current, items) {
  const known = new Set(current.map((r) => r.id));
  const fresh = [];
  items.forEach((item, idx) => {
    const run = sanitizeImportedRun(item, idx);
    if (!run || known.has(run.id)) return;
    known.add(run.id);
    fresh.push(run);
  });
  const kept = fresh.slice(0, Math.max(0, MAX_SAVED_RUNS - current.length));
  return { runs: [...kept, ...current], added: kept.length, skipped: fresh.length - kept.length };
}

/** Returns whether the runs were stored and how many of the oldest did not fit. */
export function saveRuns(runs) {
  const store = (kept) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
    return { ok: true, dropped: runs.length - kept.length };
  };
  try {
    return store(runs.slice(0, MAX_SAVED_RUNS));
  } catch {
    try {
      // Pictures take nearly all the space, so older runs give theirs up before any run is lost.
      return store(runs.slice(0, MAX_SAVED_RUNS).map((r, i) => (i > 4 ? { ...r, thumbnail: '' } : r)));
    } catch {
      return { ok: false, dropped: 0 };
    }
  }
}

const SAMPLE_NOTE = 'Made-up example numbers, not measured on real hardware';

function makeSampleTimeline(baseMs, noiseMs, spikeEvery, driftMs) {
  return Array.from({ length: 120 }, (_, i) => {
    const wave = Math.sin(i * 0.45) * noiseMs + Math.cos(i * 1.15) * noiseMs * 0.45;
    const spike = spikeEvery > 0 && i % spikeEvery === 7 ? noiseMs * 4.8 : 0;
    return Number((baseMs + (i / 120) * driftMs + wave + spike).toFixed(2));
  });
}

function makeSample(fields) {
  return aggregatePasses([
    {
      isSample: true,
      benchVersion: BENCH_VERSION,
      powerSource: 'unknown',
      notes: SAMPLE_NOTE,
      durationSec: 30,
      timestamp: '2026-12-22T12:00:00.000Z',
      thumbnail: '',
      ...fields,
    },
  ]);
}

function makeGpuSample(fields) {
  const run = {
    suiteMode: 'gpu', testMode: 'onscreen', gpu: 'Example handheld GPU', workloadId: 'combined', workloadName: 'Extreme Combined',
    tierId: 'heavy', tierLabel: 'Heavy', renderWidth: 1920, renderHeight: 1080, resMode: '1080p', resLabel: '1080p', resLocked: true, resScale: 1,
    ...fields,
  };
  return makeSample({ ...run, totalFrames: Math.round(run.avgFps * 30), avgMs: Number((1000 / run.avgFps).toFixed(2)), score: computeGpuScore(run) });
}

function makeCpuSample(fields) {
  const run = {
    suiteMode: 'cpu', gpu: 'Example 8-core handheld CPU', workloadId: 'suite', workloadName: '1T + Multi Suite', tierId: 'lock0', tierLabel: LAB_LOCK_LABEL,
    viewportMode: 'lock0', detectedCores: 8, activeThreads: 8, usedWasm: true, usedSimd: true, resMode: 'wasm', resLabel: '8T WASM', ...fields,
  };
  const score = computeCpuScore(run);
  return makeSample({
    ...run, score, multiScore: score, mpRatio: Number((score / run.singleScore).toFixed(2)), totalGops: run.intGops, timelineGops: run.bucketsGops,
  });
}

function makeSocSample({ cpu, ...fields }) {
  const gpu = makeGpuSample({ gpu: 'Example handheld SoC', ...fields });
  const cpuScore = computeCpuScore(cpu);
  return makeSample({
    ...gpu, ...cpu, suiteMode: 'soc', workloadId: 'emu_balanced', workloadName: SOC_WORKLOADS.emu_balanced.name, activeThreads: 4, usedWasm: true,
    usedSimd: true, totalGops: cpu.intGops, timelineGops: cpu.bucketsGops, gpuScore: gpu.score, cpuScore, score: computeSocScore(gpu.score, cpuScore),
  });
}

/** Example pairs that show what a comparison looks like. Scores come from the live formulas; the inputs are invented. */
export function createSampleComparisonRuns(filterMode = 'all') {
  const pairs = {
    gpu: [
      makeGpuSample({
        id: 'demo_gpu_stock_odin3', label: '[SAMPLE] Handheld — Stock', watts: 13.8, avgFps: 48.5, onePctLow: 33.4, pointOnePctLow: 26.2,
        jitterMs: 2.35, stutterPct: 4.2, stabilityPct: 84.8, bucketsFps: [52.6, 44.6], timelineMs: makeSampleTimeline(18.6, 1.35, 17, 5.4),
      }),
      makeGpuSample({
        id: 'demo_gpu_pulse_odin3', label: '[SAMPLE] Handheld — Tuned', watts: 9.2, avgFps: 52.2, onePctLow: 42.6, pointOnePctLow: 38.4,
        jitterMs: 0.78, stutterPct: 0.5, stabilityPct: 98.9, bucketsFps: [52.5, 51.9], timelineMs: makeSampleTimeline(18.9, 0.45, 0, 0.35),
      }),
    ],
    cpu: [
      makeCpuSample({
        id: 'demo_cpu_stock_odin3', label: '[SAMPLE] Handheld CPU — Stock', watts: 14.6, intGops: 31.8, fpGflops: 62, simdGflops: 240, bvhMnodesSec: 116,
        cacheLatencyNs: 68.4, cacheLatency1tNs: 24.1, singleScore: 820, stabilityPct: 76.6, bucketsGops: [36.8, 36.2, 34.4, 32.6, 30.8, 29.4, 28.8, 27.6],
        perThreadGops: [5.42, 5.34, 3.82, 3.74, 3.64, 3.58, 3.16, 3.1],
      }),
      makeCpuSample({
        id: 'demo_cpu_pulse_odin3', label: '[SAMPLE] Handheld CPU — Tuned', watts: 9.6, intGops: 30.6, fpGflops: 60, simdGflops: 232, bvhMnodesSec: 118,
        cacheLatencyNs: 66.8, cacheLatency1tNs: 24.6, singleScore: 790, stabilityPct: 98.4, bucketsGops: [30.9, 30.8, 30.7, 30.6, 30.6, 30.5, 30.4, 30.4],
        perThreadGops: [5.08, 5.02, 3.74, 3.72, 3.68, 3.66, 2.86, 2.84],
      }),
    ],
    soc: [
      makeSocSample({
        id: 'demo_soc_stock_odin3', label: '[SAMPLE] Handheld SoC — Stock', watts: 15.4, avgFps: 40.5, onePctLow: 27.8, pointOnePctLow: 21.6, jitterMs: 3.12,
        stutterPct: 6.4, stabilityPct: 80.1, bucketsFps: [45.2, 36.4], timelineMs: makeSampleTimeline(21.4, 1.85, 13, 7.2),
        cpu: { intGops: 18.4, fpGflops: 36, simdGflops: 140, bvhMnodesSec: 51, cacheLatencyNs: 78.5, bucketsGops: [20.4, 19.6, 18.5, 17.6, 16.9, 16.2], perThreadGops: [5.1, 4.9, 4.3, 4.1] },
      }),
      makeSocSample({
        id: 'demo_soc_pulse_odin3', label: '[SAMPLE] Handheld SoC — Tuned', watts: 10.4, avgFps: 49.4, onePctLow: 41.2, pointOnePctLow: 36.9, jitterMs: 0.94,
        stutterPct: 0.8, stabilityPct: 97.9, bucketsFps: [49.9, 48.9], timelineMs: makeSampleTimeline(19.9, 0.55, 0, 0.5),
        cpu: { intGops: 16.8, fpGflops: 33, simdGflops: 128, bvhMnodesSec: 55, cacheLatencyNs: 72.1, bucketsGops: [17.0, 16.9, 16.8, 16.8, 16.7, 16.6], perThreadGops: [4.35, 4.3, 4.1, 4.05] },
      }),
    ],
  };
  return pairs[filterMode] || [...pairs.gpu, ...pairs.cpu, ...pairs.soc];
}
