import { computeGpuScore } from './scoring.js';

/** One pass over all five camera shots. Thermal stability only compares whole cycles, because shots differ in load. */
export const CYCLE_MS = 15000;

const DISPLAY_WINDOW_MS = 500;
const TIMELINE_POINTS = 120;

const round = (value, digits) => Number(value.toFixed(digits));
const average = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** FPS in equal windows of wall time. Frames that straddle a boundary are shared between both windows. */
export function fpsByWindow(frameTimesMs, windowMs) {
  let totalMs = 0;
  for (const ms of frameTimesMs) totalMs += ms;
  const count = Math.max(1, Math.round(totalMs / windowMs));
  const frames = new Float64Array(count);
  let start = 0;
  for (const ms of frameTimesMs) {
    const end = start + ms;
    let w = Math.min(count - 1, Math.floor(start / windowMs));
    let from = start;
    while (w < count - 1 && end > (w + 1) * windowMs) {
      frames[w] += ((w + 1) * windowMs - from) / ms;
      from = (w + 1) * windowMs;
      w++;
    }
    frames[w] += (end - from) / ms;
    start = end;
  }
  const lastMs = Math.max(1, totalMs - windowMs * (count - 1));
  return Array.from(frames, (n, i) => (n * 1000) / (i < count - 1 ? windowMs : lastMs));
}

/** Last quarter against first quarter of equal-work periods, as a percentage. Null when there is nothing to compare. */
export function sustainedPct(rates) {
  if (rates.length < 2) return null;
  const quarter = Math.max(1, Math.round(rates.length / 4));
  const early = average(rates.slice(0, quarter));
  const late = average(rates.slice(-quarter));
  return early > 0 ? round(Math.min(100, (late / early) * 100), 1) : null;
}

/** Display refresh rate from animation-frame gaps recorded while nothing is being rendered. */
export function estimateRefreshHz(deltasMs) {
  const usable = deltasMs.filter((ms) => ms > 1 && ms < 100).sort((a, b) => a - b);
  if (usable.length < 20) return 0;
  const median = usable[usable.length >> 1];
  const steady = usable.filter((ms) => Math.abs(ms - median) < median * 0.2);
  return Math.round(1000 / average(steady));
}

/** Finds time spent at the display limit, where the GPU could have gone faster but was not allowed to. */
export function detectDisplayCap(frameTimesMs, refreshHz) {
  if (!(refreshHz > 0) || frameTimesMs.length < 20) return { capped: false, hz: 0, cappedPct: 0 };
  const windows = fpsByWindow(frameTimesMs, DISPLAY_WINDOW_MS);
  // Displays that change speed on demand can idle slower than they run. The limit is then unknown, so claim nothing.
  if (Math.max(...windows) > refreshHz * 1.1) return { capped: false, hz: 0, cappedPct: 0 };
  const cappedPct = (windows.filter((fps) => fps >= refreshHz * 0.95).length / windows.length) * 100;
  if (cappedPct >= 5) return { capped: true, hz: refreshHz, cappedPct: round(cappedPct, 1) };

  // Every frame waiting for exactly N refreshes is a lock at refresh/N, which also hides real speed.
  const interval = 1000 / refreshHz;
  const steps = Math.round(frameTimesMs[frameTimesMs.length >> 1] / interval);
  const locked = frameTimesMs.filter((ms) => Math.abs(ms / interval - steps) < 0.12).length / frameTimesMs.length;
  if (steps >= 2 && locked >= 0.97) return { capped: true, hz: Math.round(refreshHz / steps), cappedPct: 100 };
  return { capped: false, hz: 0, cappedPct: round(cappedPct, 1) };
}

/** Shrinks a series to 120 points while keeping spikes visible. */
export function downsampleTimeline(values) {
  if (values.length <= TIMELINE_POINTS) return Array.from(values, (v) => round(v, 2));
  const stride = values.length / TIMELINE_POINTS;
  return Array.from({ length: TIMELINE_POINTS }, (_, i) => {
    const chunk = values.slice(Math.floor(i * stride), Math.floor((i + 1) * stride));
    const mean = average(chunk);
    const peak = Math.max(...chunk);
    return round(peak > mean * 1.4 ? mean * 0.35 + peak * 0.65 : mean, 2);
  });
}

const EMPTY_STATS = {
  totalFrames: 0, avgMs: 0, medianMs: 0, avgFps: 0, onePctLow: 0, pointOnePctLow: 0, minFps: 0, maxFps: 0, jitterMs: 0,
  stutterPct: 0, stabilityPct: null, score: 0, timelineMs: [], bucketsFps: [], vsyncCapped: false, vsyncHz: 0, cappedPct: 0,
};

/** Full statistics for an on-screen run. Runs once, when the run ends. */
export function computeFrameStats(frameTimesMs, meta = {}) {
  const n = frameTimesMs.length;
  if (n === 0) return { ...EMPTY_STATS };

  const slowestFirst = Float64Array.from(frameTimesMs).sort((a, b) => b - a);
  let sum = 0;
  for (const ms of slowestFirst) sum += ms;
  const avgMs = sum / n;
  const medianMs = n % 2 === 1 ? slowestFirst[n >> 1] : (slowestFirst[(n >> 1) - 1] + slowestFirst[n >> 1]) / 2;
  const lowFps = (share) => 1000 / average(Array.from(slowestFirst.subarray(0, Math.max(1, Math.ceil(n * share)))));

  const stutterThreshold = Math.max(medianMs * 1.5, medianMs + 4);
  let squaredSteps = 0;
  let stutters = 0;
  for (let i = 0; i < n; i++) {
    if (frameTimesMs[i] > stutterThreshold) stutters++;
    if (i > 0) squaredSteps += (frameTimesMs[i] - frameTimesMs[i - 1]) ** 2;
  }

  const cycles = fpsByWindow(frameTimesMs, CYCLE_MS);
  const cap = detectDisplayCap(frameTimesMs, meta.refreshHz);
  const avgFps = 1000 / avgMs;
  return {
    totalFrames: n,
    avgMs: round(avgMs, 2),
    medianMs: round(medianMs, 2),
    avgFps: round(avgFps, 1),
    onePctLow: round(lowFps(0.01), 1),
    pointOnePctLow: round(lowFps(0.001), 1),
    minFps: round(1000 / slowestFirst[0], 1),
    maxFps: round(1000 / slowestFirst[n - 1], 1),
    jitterMs: round(n > 1 ? Math.sqrt(squaredSteps / (n - 1)) : 0, 2),
    stutterPct: round((stutters / n) * 100, 2),
    stabilityPct: sustainedPct(cycles),
    score: computeGpuScore({ ...meta, avgFps }),
    timelineMs: downsampleTimeline(frameTimesMs),
    bucketsFps: (cycles.length >= 2 ? cycles : fpsByWindow(frameTimesMs, 1000)).map((fps) => round(fps, 1)),
    vsyncCapped: cap.capped,
    vsyncHz: cap.hz,
    cappedPct: cap.cappedPct,
  };
}

const FINE_BINS = 2000; // 0.1 ms wide, up to 200 ms
const COARSE_BINS = 800; // 10 ms wide, beyond that

/** Running statistics for the live display. Cost per update is constant however long the run is. */
export class FrameAccumulator {
  constructor() {
    this.count = 0;
    this.sumMs = 0;
    this.squaredSteps = 0;
    this.lastMs = 0;
    this.binCount = new Uint32Array(FINE_BINS + COARSE_BINS);
    this.binSum = new Float64Array(FINE_BINS + COARSE_BINS);
    this.cycleFrames = [];
  }

  push(ms) {
    if (this.count > 0) this.squaredSteps += (ms - this.lastMs) ** 2;
    const bin = ms < 200 ? Math.floor(ms * 10) : Math.min(FINE_BINS + COARSE_BINS - 1, FINE_BINS + Math.floor((ms - 200) / 10));
    this.binCount[bin]++;
    this.binSum[bin] += ms;
    const cycle = Math.floor(this.sumMs / CYCLE_MS);
    this.cycleFrames[cycle] = (this.cycleFrames[cycle] || 0) + 1;
    this.count++;
    this.sumMs += ms;
    this.lastMs = ms;
  }

  _lowFps(share) {
    const wanted = Math.max(1, Math.ceil(this.count * share));
    let left = wanted;
    let sum = 0;
    for (let i = this.binCount.length - 1; i >= 0 && left > 0; i--) {
      const inBin = this.binCount[i];
      if (inBin === 0) continue;
      const take = Math.min(left, inBin);
      sum += (this.binSum[i] / inBin) * take;
      left -= take;
    }
    return (wanted * 1000) / sum;
  }

  snapshot() {
    if (this.count === 0) return { ...EMPTY_STATS };
    const wholeCycles = Math.floor(this.sumMs / CYCLE_MS + 0.01);
    return {
      totalFrames: this.count,
      avgMs: this.sumMs / this.count,
      avgFps: (this.count * 1000) / this.sumMs,
      onePctLow: this._lowFps(0.01),
      pointOnePctLow: this._lowFps(0.001),
      jitterMs: this.count > 1 ? Math.sqrt(this.squaredSteps / (this.count - 1)) : 0,
      stabilityPct: sustainedPct(Array.from(this.cycleFrames.slice(0, wholeCycles), (f) => f || 0)),
    };
  }
}
