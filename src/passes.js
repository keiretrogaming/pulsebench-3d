import { computeSocScore } from './scoring.js';

/** Numbers kept from every pass, so later comparisons know how repeatable each one was. */
export const PASS_KEYS = [
  'score', 'avgFps', 'onePctLow', 'pointOnePctLow', 'jitterMs', 'stutterPct', 'stabilityPct', 'gpuMs', 'gpuBusyPct', 'worstShotFps',
  'gpuScore', 'cpuScore', 'singleScore', 'multiScore', 'mpRatio', 'intGops', 'fpGflops', 'simdGflops', 'cacheLatencyNs', 'cacheLatency1tNs', 'bvhMnodesSec',
];

/** Assumed ± margin in percent for a metric measured only once. */
const SINGLE_PASS_MARGIN_PCT = {
  onePctLow: 8, pointOnePctLow: 20, jitterMs: 15, stutterPct: 40, cacheLatencyNs: 8, cacheLatency1tNs: 8, bvhMnodesSec: 8, singleScore: 8, mpRatio: 8,
};
const DEFAULT_SINGLE_PASS_MARGIN_PCT = 4;
/** Two runs drift apart by up to about 3% even when the passes inside each run agree perfectly. */
const MIN_MARGIN_PCT = 1.5;
/** ± margin per percent of pass-to-pass range, by number of passes: two equal devices get told apart about once in 100 tries. */
const MARGIN_PER_RANGE = { 2: 4.4, 3: 1.35, 4: 0.8 };
const MARGIN_PER_RANGE_FROM_5 = 0.6;

export function pickPassNumbers(run) {
  return Object.fromEntries(PASS_KEYS.filter((key) => Number.isFinite(run[key])).map((key) => [key, run[key]]));
}

const medianOf = (values) => [...values].sort((a, b) => a - b)[(values.length - 1) >> 1];

const spreadPct = (values) => {
  const median = medianOf(values);
  return median > 0 ? ((Math.max(...values) - Math.min(...values)) / median) * 100 : 0;
};

/** Middle value of every number, so one unlucky reading never decides a result. Combined numbers follow from their parts. */
function medianNumbers(runs) {
  const numbers = {};
  for (const key of PASS_KEYS) {
    const values = runs.map((r) => r[key]).filter(Number.isFinite);
    if (values.length > 0) numbers[key] = medianOf(values);
  }
  if (numbers.singleScore > 0 && numbers.multiScore > 0) numbers.mpRatio = Number((numbers.multiScore / numbers.singleScore).toFixed(2));
  if (runs[0].suiteMode === 'soc') numbers.score = computeSocScore(numbers.gpuScore, numbers.cpuScore);
  return numbers;
}

/** Reports the middle value of every metric. Charts come from the pass with the middle score. */
export function aggregatePasses(runs) {
  const byScore = [...runs].sort((a, b) => a.score - b.score);
  const cappedRuns = runs.filter((r) => r.vsyncCapped);
  return {
    ...byScore[(byScore.length - 1) >> 1],
    ...medianNumbers(runs),
    ...(cappedRuns.length > 0 && {
      vsyncCapped: true,
      vsyncHz: cappedRuns[0].vsyncHz,
      cappedPct: Math.max(...cappedRuns.map((r) => r.cappedPct || 0)),
    }),
    passCount: runs.length,
    passResults: runs.map(pickPassNumbers),
    passSpreadPct: runs.length > 1 ? Number(spreadPct(runs.map((r) => r.score)).toFixed(1)) : null,
  };
}

function marginPct(run, key) {
  const values = (run.passResults || []).map((p) => p[key]).filter(Number.isFinite);
  if (values.length < 2) return SINGLE_PASS_MARGIN_PCT[key] ?? DEFAULT_SINGLE_PASS_MARGIN_PCT;
  return Math.max(MIN_MARGIN_PCT, spreadPct(values) * (MARGIN_PER_RANGE[values.length] ?? MARGIN_PER_RANGE_FROM_5));
}

/** Compares one metric. A gap that the runs' own pass-to-pass wobble could produce by chance counts as noise. */
export function judgeDelta(runA, runB, key, higherBetter, valueOf = (run) => run[key]) {
  const a = valueOf(runA);
  const b = valueOf(runB);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return null;
  const deltaPct = ((b - a) / a) * 100;
  const margin = marginPct(runA, key) + marginPct(runB, key);
  const verdict = Math.abs(deltaPct) <= margin ? 'noise' : deltaPct > 0 === higherBetter ? 'better' : 'worse';
  return { deltaPct, marginPct: Number(margin.toFixed(1)), verdict };
}
