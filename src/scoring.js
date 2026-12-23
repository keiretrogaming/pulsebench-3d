/**
 * Scores are relative to one real reference device, so every number has a plain meaning:
 * 10,000 GPU points = as fast as the reference GPU at that same preset and resolution.
 */
export const GPU_REFERENCE_POINTS = 10000;
export const GPU_REFERENCE_NAME = 'Radeon 890M, plugged in, Chrome 159, 2026-12-22';

const REFERENCE_PIXELS = [1280 * 720, 1920 * 1080, 2560 * 1440, 3840 * 2160];

/** Measured ms per frame on the reference GPU over the whole camera path, one value per size in REFERENCE_PIXELS. */
const GPU_REFERENCE_MS = {
  silicon: {
    lite: [2.37, 4.02, 6.27, 13.48],
    standard: [5.78, 9.25, 14.74, 34.36],
    heavy: [13.79, 19.15, 28.38, 63.73],
    extreme: [30.49, 40.79, 57.08, 136.09],
  },
  shader: {
    lite: [3.89, 9.51, 18.64, 59.75],
    standard: [6.65, 13.78, 26.36, 88.03],
    heavy: [13.74, 28.88, 56.0, 193.31],
    extreme: [28.08, 51.47, 99.57, 367.16],
  },
  combined: {
    lite: [2.16, 3.71, 5.93, 13.31],
    standard: [4.75, 8.24, 13.58, 34.77],
    heavy: [10.16, 16.2, 27.02, 70.63],
    extreme: [24.92, 35.89, 60.32, 178.72],
  },
};

/** Exact at the four fixed resolutions. Other window sizes follow the power curve through the two nearest ones. */
export function referenceFrameMs(workloadId, tierId, pixels) {
  const byTier = GPU_REFERENCE_MS[workloadId] || GPU_REFERENCE_MS.combined;
  const ms = byTier[tierId] || byTier.standard;
  const exact = REFERENCE_PIXELS.indexOf(pixels);
  if (exact >= 0) return ms[exact];
  const above = REFERENCE_PIXELS.findIndex((p) => p > pixels);
  const hi = above === -1 ? REFERENCE_PIXELS.length - 1 : Math.max(1, above);
  const lo = hi - 1;
  const exponent = Math.log(ms[hi] / ms[lo]) / Math.log(REFERENCE_PIXELS[hi] / REFERENCE_PIXELS[lo]);
  return ms[lo] * (pixels / REFERENCE_PIXELS[lo]) ** exponent;
}

export function computeGpuScore({ avgFps, workloadId, tierId, renderWidth = 1920, renderHeight = 1080 }) {
  if (!(avgFps > 0)) return 0;
  return Math.round((GPU_REFERENCE_POINTS * avgFps * referenceFrameMs(workloadId, tierId, renderWidth * renderHeight)) / 1000);
}

/** One thread of the reference CPU scores 1,000 points. */
export const CPU_REFERENCE = {
  name: 'Ryzen AI 9 HX 370, one thread on a fast (Zen 5) core, plugged in, Chrome 159, 2026-12-22',
  points: 1000,
  rates: { intGops: 10.7, fpGflops: 14, simdGflops: 55.7, bvhMnodesSec: 99 },
};

/** Geometric mean of throughput against the reference thread: N perfectly scaling threads score exactly N times one. */
export function computeCpuScore(rates) {
  const ratios = Object.entries(CPU_REFERENCE.rates)
    .filter(([key]) => key !== 'simdGflops' || rates.simdGflops > 0)
    .map(([key, reference]) => (rates[key] || 0) / reference);
  if (ratios.some((r) => !(r > 0))) return 0;
  const meanLog = ratios.reduce((sum, r) => sum + Math.log(r), 0) / ratios.length;
  return Math.round(CPU_REFERENCE.points * Math.exp(meanLog));
}

/** Equal-weight geometric mean, so gaining 10% on either half moves the score by the same amount. */
export function computeSocScore(gpuScore, cpuScore) {
  return Math.round(Math.sqrt(Math.max(0, gpuScore) * Math.max(0, cpuScore)));
}
