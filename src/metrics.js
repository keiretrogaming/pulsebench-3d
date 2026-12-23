import { judgeDelta } from './passes.js';

/** One definition per metric, shared by the results window, the compare window and both PNG scorecards. */
const METRICS = {
  score: { label: 'SCORE', unit: 'PTS', digits: 0 },
  avgFps: { label: 'AVG FPS', unit: 'FPS', digits: 1 },
  onePctLow: { label: '1% LOW', unit: 'FPS', digits: 1 },
  pointOnePctLow: { label: '0.1% LOW', unit: 'FPS', digits: 1 },
  jitterMs: { label: 'JITTER', unit: 'ms', digits: 2, lowerBetter: true },
  stutterPct: { label: 'STUTTER', unit: '%', digits: 1, lowerBetter: true },
  gpuMs: { label: 'GPU TIME', unit: 'ms', digits: 2, lowerBetter: true },
  worstShotFps: { label: 'SLOWEST SHOT', unit: 'FPS', digits: 1 },
  gpuBusyPct: { label: 'GPU BUSY', unit: '%', digits: 1, info: true },
  passSpreadPct: { label: 'PASS SPREAD', unit: '%', digits: 1, info: true },
  stabilityPct: { label: 'STABILITY', unit: '%', digits: 1 },
  singleScore: { label: 'SINGLE-CORE', unit: 'PTS', digits: 0 },
  mpRatio: { label: 'MP SCALING', unit: '×', digits: 2 },
  intGops: { label: 'INT64', unit: 'GOPS', digits: 1 },
  fpGflops: { label: 'FP64', unit: 'GFLOPS', digits: 1 },
  simdGflops: { label: 'SIMD FP32', unit: 'GFLOPS', digits: 1 },
  cacheLatency1tNs: { label: '4MB LATENCY 1T', unit: 'ns', digits: 1, lowerBetter: true },
  cacheLatencyNs: { label: '4MB LATENCY', unit: 'ns', digits: 1, lowerBetter: true },
  bvhMnodesSec: { label: 'POINTER RATE', unit: 'MN/s', digits: 1 },
  activeThreads: { label: 'CPU THREADS', unit: 'T', digits: 0, info: true },
  cpuDutyPct: { label: 'CPU DUTY', unit: '%', digits: 1, info: true },
};

/** A zero here means "not measured", never a real result. */
const ZERO_IS_MISSING = new Set(['simdGflops', 'fpGflops', 'intGops', 'cacheLatencyNs', 'cacheLatency1tNs', 'bvhMnodesSec', 'worstShotFps', 'activeThreads']);

function metricKeys(run) {
  if (run.suiteMode === 'cpu') {
    return run.singleScore > 0 && run.multiScore > 0
      ? ['singleScore', 'mpRatio', 'intGops', 'fpGflops', 'simdGflops', 'cacheLatency1tNs', 'cacheLatencyNs', 'stabilityPct']
      : ['intGops', 'fpGflops', 'simdGflops', 'cacheLatencyNs', 'bvhMnodesSec', 'activeThreads', 'cpuDutyPct', 'stabilityPct'];
  }
  const uncapped = run.testMode === 'uncapped';
  if (run.suiteMode === 'soc') {
    return uncapped
      ? ['avgFps', 'gpuMs', 'worstShotFps', 'intGops', 'activeThreads', 'stabilityPct']
      : ['avgFps', 'onePctLow', 'jitterMs', 'intGops', 'activeThreads', 'stabilityPct'];
  }
  return uncapped
    ? ['avgFps', 'gpuMs', 'worstShotFps', 'gpuBusyPct', 'passSpreadPct', 'stabilityPct']
    : ['avgFps', 'onePctLow', 'pointOnePctLow', 'jitterMs', 'stutterPct', 'stabilityPct'];
}

function describe(key, run) {
  const meta = METRICS[key];
  const raw = run[key];
  const missing = !Number.isFinite(raw) || (raw === 0 && ZERO_IS_MISSING.has(key));
  let { label } = meta;
  if (key === 'intGops' && run.usedWasm === false) label = 'INT32';
  if (key === 'cacheLatencyNs' && run.activeThreads > 1) label = `4MB LATENCY ${run.activeThreads}T`;
  return { key, ...meta, label, value: missing ? null : raw, higherBetter: !meta.lowerBetter };
}

export function getRunMetrics(run) {
  return metricKeys(run).map((key) => describe(key, run));
}

export function formatValue(value, digits, unit = '') {
  if (!Number.isFinite(value)) return 'n/a';
  const text = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return unit === '%' || unit === '×' || unit === 'T' ? `${text}${unit}` : unit ? `${text} ${unit}` : text;
}

export const formatMetric = (metric) => formatValue(metric.value, metric.digits, metric.unit);

const EFFICIENCY = {
  fpsPerWatt: { label: 'FPS / WATT', unit: 'FPS/W', digits: 2, from: 'avgFps' },
  gopsPerWatt: { label: 'GOPS / WATT', unit: 'GOPS/W', digits: 2, from: 'intGops' },
};

/** Metrics measured the same way in every version. Scores, stability and most CPU kernels changed in v2. */
const KEPT_ACROSS_VERSIONS = new Set(['avgFps', 'onePctLow', 'pointOnePctLow', 'jitterMs', 'stutterPct', 'intGops']);

const majorVersion = (run) => (run.benchVersion || '1').split('.')[0];
export const sameScoring = (runA, runB) => majorVersion(runA) === majorVersion(runB);

/** Rows for an A/B view: score first, then measured metrics, then efficiency when both runs have watts. */
export function getCompareRows(runA, runB) {
  const keys = ['score', ...metricKeys(runA)].filter((key) => !METRICS[key].info && (sameScoring(runA, runB) || KEPT_ACROSS_VERSIONS.has(key)));
  const rows = keys.map((key) => {
    const a = describe(key, runA);
    const b = describe(key, runB);
    return {
      key, label: a.label, unit: a.unit, digits: a.digits, a: a.value, b: b.value,
      judged: judgeDelta(runA, runB, key, a.higherBetter, (run) => describe(key, run).value ?? NaN),
    };
  });
  if (runA.watts > 0 && runB.watts > 0) {
    const key = runA.suiteMode === 'cpu' ? 'gopsPerWatt' : 'fpsPerWatt';
    const { from, ...meta } = EFFICIENCY[key];
    const valueOf = (run) => run[from] / run.watts;
    rows.push({ key, ...meta, a: valueOf(runA), b: valueOf(runB), judged: judgeDelta(runA, runB, from, true, valueOf) });
  }
  return rows;
}

export function versionLabel(run) {
  return `v${run.benchVersion || '1'}`;
}

/** Test conditions in one line. Anything the browser would not reveal is left out rather than guessed. */
export function describeConditions(run) {
  if (run.isSample) return `${versionLabel(run)} · Made-up example`;
  const knownBrowser = run.browserName && run.browserName !== 'Unknown';
  const parts = [versionLabel(run), knownBrowser ? `${run.browserName} ${run.browserMajor || ''}`.trim() : 'Unknown browser'];
  if (run.suiteMode !== 'cpu' && run.testMode === 'onscreen' && run.refreshHz > 0) parts.push(`${run.refreshHz} Hz display`);
  if (run.powerSource === 'battery') parts.push(Number.isFinite(run.batteryPct) ? `Battery ${run.batteryPct}%` : 'Battery');
  if (run.powerSource === 'external') parts.push('Charger');
  if (run.powerSource === 'mixed') parts.push('Charger changed mid-run');
  if (run.softwareGpu) parts.push('Software GPU');
  if (run.passCount > 1) parts.push(`${run.passCount} passes, spread ${formatValue(run.passSpreadPct, 1, '%')}`);
  else if (run.passCount === 1) parts.push('1 pass');
  return parts.join(' · ');
}

/** Below this a run is still valid, but it takes minutes and a lighter preset tells the user just as much. */
const TOO_HEAVY_FPS = 15;
export const isPresetTooHeavy = ({ avgFps, tierId }) => avgFps > 0 && avgFps < TOO_HEAVY_FPS && tierId !== 'lite';

/** Plain-language warnings about anything that makes this result less trustworthy. */
export function getRunNotices(run) {
  const notices = [];
  if (run.softwareGpu) {
    notices.push('No graphics chip was used. The browser drew this in software on the CPU.');
  } else if (run.testMode === 'uncapped') {
    if (!Number.isFinite(run.gpuMs)) {
      notices.push('This browser does not share GPU timers, so GPU time is not shown. FPS and score are not affected.');
    } else if (run.gpuBusyPct < 80) {
      notices.push(`The GPU was only busy ${formatValue(run.gpuBusyPct, 0, '%')} of the time. The CPU or browser held it back, so a heavier preset will measure the GPU better.`);
    }
  }
  if (run.suiteMode !== 'cpu' && isPresetTooHeavy(run)) {
    notices.push('This preset is very heavy for this device. The result is valid, but a lighter preset will finish sooner. Only compare runs that used the same preset.');
  }
  if (run.sandboxSingleThread) notices.push('This page is not allowed to start worker threads, so only one thread was tested.');
  if (run.powerSource === 'mixed') notices.push('The charger was connected or removed during the run. Run it again on one power source.');
  if (run.passSpreadPct > 5) {
    const cores = run.suiteMode === 'cpu' ? ' On chips with fast and slow cores, the system may also have moved the test between them.' : '';
    notices.push(`Passes differed by ${formatValue(run.passSpreadPct, 1, '%')}. Close other apps, let the device cool and run it again.${cores}`);
  }
  return notices;
}
