export const SHOT_FPS = [70, 95, 120, 80, 48];
export const HEAVY_1080P = { workloadId: 'combined', tierId: 'heavy', renderWidth: 1920, renderHeight: 1080 };

/** Frame times for a 15 s, 5-shot camera loop. `throttle(t)` scales FPS over time; `cap` models a display limit. */
export function simulateFrames(durationSec, throttle = () => 1, shotFps = SHOT_FPS, cap = Infinity) {
  const frames = [];
  let t = 0;
  while (t < durationSec) {
    const fps = Math.min(cap, shotFps[Math.floor((t % 15) / 3)] * throttle(t));
    frames.push(1000 / fps);
    t += 1 / fps;
  }
  return frames;
}

export const near = (actual, expected, tolerance) => Math.abs(actual - expected) <= tolerance;

/** Batches from `threads` identical threads that scale perfectly. */
export function perfectBatches(threads, { latencyNs = 30, count = 40, gapMs = 0, slowdown = () => 1 } = {}) {
  const hops = 262144;
  const batches = [];
  for (let threadId = 0; threadId < threads; threadId++) {
    let t = 1000;
    for (let i = 0; i < count; i++) {
      const s = slowdown((t - 1000) / 1000);
      const intMs = 25 * s;
      const fpMs = 25 * s;
      const simdMs = 25 * s;
      const chaseMs = ((hops * latencyNs) / 1e6) * s;
      const warmLapMs = chaseMs / 4;
      const busy = intMs + fpMs + simdMs + warmLapMs + chaseMs;
      batches.push({
        threadId, startMs: t, endMs: t + busy, intMs, fpMs, simdMs, chaseMs,
        intOps: 2e8, fpOps: 3e8, simdOps: 1.5e9, chaseHops: hops,
      });
      t += busy + gapMs;
    }
  }
  return batches;
}

/** Repeatable random numbers with a normal distribution. */
export function seededNormal(seed = 1) {
  const uniform = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

/** A WebGL2 stand-in whose GPU finishes every frame at once. */
export function fakeGl() {
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3,
    getExtension: () => null,
    fenceSync: () => ({}),
    getSyncParameter: () => 3,
    deleteSync: () => {},
    flush: () => {},
    isContextLost: () => false,
  };
  return { gl };
}
