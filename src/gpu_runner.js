import { downsampleTimeline, sustainedPct } from './frame_stats.js';
import { computeGpuScore } from './scoring.js';

/** Every device renders these exact poses, evenly spaced over the 15 s camera path: 30 per shot. */
export const LOOP_FRAMES = 150;
const LOOP_SEC = 15;
const SHOTS = 5;
const FRAMES_PER_SHOT = LOOP_FRAMES / SHOTS;
const WARMUP_FRAMES = 30;
const PRESENT_EVERY = 15; // a cheap on-screen preview, at the same frames on every device

const QUEUE_TARGET_MS = 24;
const MIN_QUEUE = 2;
const MAX_QUEUE = 8;
/** Browsers round shorter sleeps up to 4 ms. */
const MIN_SLEEP_MS = 4;
const MAX_SLEEP_MS = 50;
/** Per frame. Fast enough to forget one hiccup within seconds, slow enough to remember a timer that is always late. */
const LATENESS_DECAY = 0.99;
const STALL_MS = 2500;
const STALL_FRAMES = 20;

const poseTime = (frame) => ((frame % LOOP_FRAMES) / LOOP_FRAMES) * LOOP_SEC;

let wake = null;
let channel = null;
/**
 * Returns to the event loop so WebGL fences can update and Stop still works. Long waits sleep, because a CPU core that
 * spins takes power away from the GPU on phones and handhelds. Short ones skip the 4 ms timer clamp.
 */
function yieldToBrowser(waitMs) {
  if (waitMs > 0) return new Promise((resolve) => setTimeout(resolve, waitMs));
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => wake();
  }
  return new Promise((resolve) => {
    wake = resolve;
    channel.port2.postMessage(0);
  });
}

/**
 * Renders whole loops as fast as the GPU accepts them, with no display involved. Speed is frames completed per
 * second of wall time, measured with fences. GPU timer queries add the pure GPU cost where the browser has them.
 */
export async function runUncappedGpu({
  gl, renderFrame, durationSec, onWarmup = () => {}, onProgress = () => {}, shouldStop = () => false,
  now = () => performance.now(), yieldTask = yieldToBrowser,
}) {
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const queue = [];
  const waitingQueries = [];
  const gpuSamples = [];
  const intervals = [];
  const loopMs = [];
  const warmupMs = [];
  const shotMs = new Array(SHOTS).fill(0);
  let frameMs = 0;
  let startMs = 0;
  let lastDoneMs = now();
  let shotStartMs = 0;
  let loopStartMs = 0;
  let stallMs = Infinity;
  let stalled = false;
  let lateMs = 0;

  const stopReason = () => (gl.isContextLost() ? 'context-lost' : shouldStop() ? 'stopped' : stalled ? 'stalled' : null);
  const medianWarmupMs = () => [...warmupMs].sort((a, b) => a - b)[warmupMs.length >> 1];

  const complete = ({ sync, query, frame }) => {
    const doneMs = now();
    gl.deleteSync(sync);
    frameMs = frameMs ? frameMs * 0.8 + (doneMs - lastDoneMs) * 0.2 : doneMs - lastDoneMs;
    if (query) waitingQueries.push(query);
    if (frame >= 0) {
      intervals.push(doneMs - lastDoneMs);
      if (doneMs - lastDoneMs > stallMs) stalled = true;
      if ((frame + 1) % FRAMES_PER_SHOT === 0) {
        shotMs[Math.floor((frame % LOOP_FRAMES) / FRAMES_PER_SHOT)] += doneMs - shotStartMs;
        shotStartMs = doneMs;
      }
      if ((frame + 1) % LOOP_FRAMES === 0) {
        loopMs.push(doneMs - loopStartMs);
        loopStartMs = doneMs;
      }
    }
    if (frame < 0) warmupMs.push(doneMs - lastDoneMs);
    lastDoneMs = doneMs;
    lateMs *= LATENESS_DECAY;
  };

  /**
   * Sleeps until the next frame is almost done. Timers on battery can be 16 ms late, which would leave the GPU without
   * work, so each sleep ends earlier by as much as earlier ones overslept.
   */
  const rest = async () => {
    const sleepMs = Math.min(MAX_SLEEP_MS, frameMs - (now() - lastDoneMs) - lateMs);
    if (sleepMs < MIN_SLEEP_MS) return yieldTask(0);
    const fromMs = now();
    await yieldTask(sleepMs);
    lateMs = Math.min(MAX_SLEEP_MS, Math.max(lateMs, now() - fromMs - sleepMs));
  };

  const readQueries = () => {
    if (!timer) return;
    const clockJumped = gl.getParameter(timer.GPU_DISJOINT_EXT);
    if (clockJumped) {
      waitingQueries.splice(0).forEach((q) => gl.deleteQuery(q));
      for (const item of queue) {
        if (item.query) gl.deleteQuery(item.query);
        item.query = null;
      }
      return;
    }
    while (waitingQueries.length > 0 && gl.getQueryParameter(waitingQueries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = waitingQueries.shift();
      gpuSamples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  };

  const drainTo = async (limit) => {
    for (;;) {
      await (queue.length > limit && queue.length > 1 ? rest() : yieldTask(0));
      const reason = stopReason();
      if (reason) return reason;
      while (queue.length > 0 && gl.getSyncParameter(queue[0].sync, gl.SYNC_STATUS) === gl.SIGNALED) complete(queue.shift());
      readQueries();
      if (queue.length <= limit) return null;
    }
  };

  const submit = (frame, tSec) => {
    const measured = frame >= 0;
    const query = measured && timer ? gl.createQuery() : null;
    if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    renderFrame(tSec, measured && frame % PRESENT_EVERY === 0);
    if (query) gl.endQuery(timer.TIME_ELAPSED_EXT);
    queue.push({ sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), query, frame });
    gl.flush();
    const depth = frameMs > 0 ? Math.min(MAX_QUEUE, Math.max(MIN_QUEUE, Math.ceil(QUEUE_TARGET_MS / frameMs) + 1)) : MIN_QUEUE;
    return drainTo(depth - 1);
  };

  const release = (reason) => {
    for (const { sync, query } of queue) {
      gl.deleteSync(sync);
      if (query) gl.deleteQuery(query);
    }
    waitingQueries.forEach((q) => gl.deleteQuery(q));
    return { ok: false, reason };
  };

  // Warm-up visits every shot so shaders, textures and geometry are all on the GPU before the clock starts.
  for (let i = 0; i < WARMUP_FRAMES; i++) {
    const reason = await submit(-1, poseTime(Math.floor((i * LOOP_FRAMES) / WARMUP_FRAMES)));
    if (reason) return release(reason);
    // The median ignores the few frames that wait for shaders to compile.
    if (warmupMs.length >= 5) onWarmup({ frameMs: medianWarmupMs(), framesLeft: WARMUP_FRAMES - 1 - i });
  }
  const warmReason = await drainTo(0);
  if (warmReason) return release(warmReason);

  // A sleeping device or frozen page stops the clock on real work. Slow devices get room for their own slow frames.
  stallMs = Math.max(STALL_MS, medianWarmupMs() * STALL_FRAMES);
  startMs = now();
  lastDoneMs = startMs;
  shotStartMs = startMs;
  loopStartMs = startMs;
  let frame = 0;
  for (; ; frame++) {
    const elapsedMs = now() - startMs;
    if (frame > 0 && frame % LOOP_FRAMES === 0 && elapsedMs >= durationSec * 1000) break;
    const reason = await submit(frame, poseTime(frame));
    if (reason) return release(reason);
    onProgress({
      frame, elapsedMs, frameMs, loopMs, tSec: poseTime(frame), gpuMs: gpuSamples.length > 0 ? gpuSamples[gpuSamples.length - 1] : null,
      fps: intervals.length > 0 ? (intervals.length * 1000) / (lastDoneMs - startMs) : 0,
    });
  }
  const endReason = await drainTo(0);
  if (endReason) return release(endReason);
  if (stalled) return release('stalled');
  const elapsedMs = lastDoneMs - startMs;
  // Timer results can arrive a little after the frame itself.
  for (let i = 0; i < 50 && waitingQueries.length > 0; i++) {
    await yieldTask(0);
    readQueries();
  }
  waitingQueries.forEach((q) => gl.deleteQuery(q));

  return { ok: true, startMs, frames: frame, elapsedMs, loopMs, shotMs, intervals, gpuSamples };
}

const round = (value, digits) => Number(value.toFixed(digits));

/** Averages each shown frame with the hidden ones around it. Single fence times also jump when two finish at once. */
function smoothIntervals(intervals) {
  const out = [];
  for (let i = 0; i < intervals.length; i += PRESENT_EVERY) {
    const group = intervals.slice(i, i + PRESENT_EVERY);
    out.push(group.reduce((sum, v) => sum + v, 0) / group.length);
  }
  return out;
}

export function computeUncappedStats(result, meta) {
  const { frames, elapsedMs, loopMs, shotMs, intervals, gpuSamples } = result;
  const avgFps = (frames * 1000) / elapsedMs;
  const hasGpuTime = gpuSamples.length >= frames / 2;
  const gpuMs = hasGpuTime ? gpuSamples.reduce((sum, v) => sum + v, 0) / gpuSamples.length : null;
  const series = hasGpuTime ? gpuSamples : smoothIntervals(intervals);
  const sorted = Float64Array.from(series).sort();
  const groupSize = Math.ceil(loopMs.length / 60);
  const bucketsFps = [];
  for (let i = 0; i < loopMs.length; i += groupSize) {
    const group = loopMs.slice(i, i + groupSize);
    bucketsFps.push(round((group.length * LOOP_FRAMES * 1000) / group.reduce((sum, v) => sum + v, 0), 1));
  }
  return {
    totalFrames: frames,
    avgMs: round(elapsedMs / frames, 2),
    medianMs: round(sorted[sorted.length >> 1], 2),
    avgFps: round(avgFps, 1),
    gpuMs: hasGpuTime ? round(gpuMs, 2) : null,
    gpuBusyPct: hasGpuTime ? round(Math.min(100, (gpuMs * frames * 100) / elapsedMs), 1) : null,
    worstShotFps: round((loopMs.length * FRAMES_PER_SHOT * 1000) / Math.max(...shotMs), 1),
    stabilityPct: sustainedPct(loopMs.map((ms) => 1000 / ms)),
    score: computeGpuScore({ ...meta, avgFps }),
    timelineMs: downsampleTimeline(series),
    bucketsFps,
    vsyncCapped: false,
    vsyncHz: 0,
    cappedPct: 0,
  };
}
