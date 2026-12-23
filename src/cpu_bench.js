/**
 * CPU benchmark engine. It picks the best way this page is allowed to run code:
 *  1. Parallel workers from a Blob URL, with WebAssembly
 *  2. Parallel workers from a Data URI, for sandboxed frames that block Blob workers
 *  3. One time-sliced kernel on the main thread, when workers are blocked entirely
 */
import { KERNEL_CONFIG, buildCpuKernelWasmBytes, buildSimdKernelWasmBytes, createKernelHost } from './cpu_kernels.js';
import { sustainedPct } from './frame_stats.js';
import { computeCpuScore } from './scoring.js';

export const CPU_WORKLOADS = {
  single: {
    id: 'single',
    name: 'Single-Core',
    shortName: 'SINGLE-CORE',
    desc: '1 dedicated compute thread measuring peak single-core speed, integer math, FP64 and SIMD math & 4 MB cache latency.',
  },
  multi: {
    id: 'multi',
    name: 'Multi-Core',
    shortName: 'MULTI-CORE',
    desc: 'Parallel worker threads saturating all available CPU cores simultaneously.',
  },
  suite: {
    id: 'suite',
    name: '1T + Multi Suite',
    shortName: '1T + MULTI SUITE',
    desc: 'Sequential Single-Core pass followed by full Multi-Core pass to measure both scores & Multi-Core Scaling.',
  },
  soak: {
    id: 'soak',
    name: 'Thermal Soak',
    shortName: 'CPU THERMAL SOAK',
    desc: 'Sustained all-core load that tracks how far throughput falls as the CPU heats up.',
  },
};

export const SOC_WORKLOADS = {
  emu_light: {
    id: 'emu_light',
    name: 'Light Emu (2T+GPU)',
    shortName: '2T CPU + 3D GPU',
    cpuThreads: 2,
    gpuWorkload: 'combined',
    desc: '2 concurrent CPU threads + full 3D PBR/SSR GPU load (retro / light handheld gaming contention).',
  },
  emu_balanced: {
    id: 'emu_balanced',
    name: 'Balanced (4T+GPU)',
    shortName: '4T CPU + 3D GPU',
    cpuThreads: 4,
    gpuWorkload: 'combined',
    desc: '4 concurrent CPU threads + full 3D GPU load — similar to the CPU and GPU sharing power while emulating.',
  },
  torture_max: {
    id: 'torture_max',
    name: 'Max Package (nT+GPU)',
    shortName: 'ALL-CORE + 3D GPU',
    cpuThreads: 0,
    gpuWorkload: 'combined',
    desc: 'Multi-core CPU + full 3D GPU pipeline running simultaneously to test maximum SoC package power throttling.',
  },
  soc_soak: {
    id: 'soc_soak',
    name: 'SoC Thermal Soak',
    shortName: 'SOC THERMAL SOAK',
    cpuThreads: 4,
    gpuWorkload: 'soak',
    desc: '3–10m of CPU + 3D GPU load together, for comparing power and tuning profiles.',
  },
};

/** Same bytes for every session, so build them once. */
const wasmBytes = buildCpuKernelWasmBytes();
const simdBytes = buildSimdKernelWasmBytes();

export const MAX_THREADS = 64;
const WARM_MS = 300;
const TARGET_BATCH_MS = 100;
const MAIN_THREAD_CHASE_MS = 3;
const LIVE_UPDATE_MS = 250;
const STALL_MS = 2500;
/** Timed blocks this many clock steps long are accurate to about 2%. */
const MIN_CLOCK_STEPS = 50;
const absoluteNow = () => performance.timeOrigin + performance.now();

/**
 * Worker body. It is sent to workers as source text, so it may only use its arguments and browser globals.
 * After `start` the worker runs batches back to back on its own; waiting for the main thread would leave the core idle.
 */
function workerMain(scope, host, warmMs, targetBatchMs) {
  const channel = new MessageChannel();
  let threadId = 0;
  let scale = 1;
  let batchId = 0;
  const run = (batchScale, chaseMs) => host.runBatch((++batchId * 2654435761 + threadId * 97531) >>> 0, batchScale, chaseMs);

  channel.port1.onmessage = () => {
    scope.postMessage({ type: 'batch', threadId, ...run(scale) });
    channel.port2.postMessage(0);
  };

  scope.onmessage = async ({ data }) => {
    if (data.type === 'init') {
      threadId = data.threadId;
      scope.postMessage({ type: 'ready', ...(await host.init(data.wasmBytes, data.simdBytes, threadId)) });
    } else if (data.type === 'warm') {
      // Browsers swap in optimised code between calls, so warm-up needs several short rounds, not one long one.
      const small = 0.05;
      let start = performance.now();
      do run(small, 0);
      while (performance.now() - start < warmMs);
      // Now that the fast code is in place, time many rounds together. One round can be shorter than a clock step.
      let rounds = 0;
      let elapsedMs;
      start = performance.now();
      do {
        run(small, 0);
        rounds++;
        elapsedMs = performance.now() - start;
      } while (elapsedMs < warmMs / 2);
      scale = Math.min(4, Math.max(0.05, (targetBatchMs * small * rounds) / elapsedMs));
      scope.postMessage({ type: 'warmed' });
    } else if (data.type === 'start') {
      channel.port2.postMessage(0);
    }
  };
}

const buildWorkerSource = () =>
  `(${workerMain})(self,(${createKernelHost})(${JSON.stringify(KERNEL_CONFIG)}),${WARM_MS},${TARGET_BATCH_MS});`;

const emptyCpuStats = (activeThreads) => ({
  totalBatches: 0,
  activeThreads,
  intGops: 0,
  fpGflops: 0,
  simdGflops: 0,
  totalGops: 0,
  cacheLatencyNs: 0,
  bvhMnodesSec: 0,
  cpuDutyPct: 0,
  stabilityPct: null,
  mpRatio: activeThreads <= 1 ? 1 : 0,
  singleScore: 0,
  multiScore: 0,
  score: 0,
  bucketsGops: [],
  timelineGops: [],
  perThreadGops: [],
});

const RATE_KINDS = [
  { ops: 'intOps', ms: 'intMs' },
  { ops: 'fpOps', ms: 'fpMs' },
  { ops: 'simdOps', ms: 'simdMs' },
];

/**
 * Latency of a thread's fastest quarter of blocks. Other programs evicting the shared cache can only add time, in
 * bursts of up to five times, so an average would measure them instead of the chip. A block is as many batches as the
 * browser's clock needs to time them properly. Returns 0 when nothing could be timed.
 */
function undisturbedLatencyNs(batches, clockTickMs) {
  const blocks = [];
  let open = { ms: 0, hops: 0 };
  for (const b of batches) {
    open.ms += b.chaseMs;
    open.hops += b.chaseHops;
    if (open.ms >= clockTickMs * MIN_CLOCK_STEPS) {
      blocks.push(open);
      open = { ms: 0, hops: 0 };
    }
  }
  if (blocks.length === 0) blocks.push(open);
  const sorted = blocks.map(({ ms, hops }) => (ms * 1e6) / hops).sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 4)];
}

/** INT64 throughput in equal slices of the period when every thread was running. */
function gopsOverTime(batches, threads) {
  const spanStart = Math.min(...threads.map((t) => t.startMs));
  const spanEnd = Math.max(...threads.map((t) => t.endMs));
  let start = Math.max(...threads.map((t) => t.startMs));
  let end = Math.min(...threads.map((t) => t.endMs));
  if (end - start < (spanEnd - spanStart) / 2) [start, end] = [spanStart, spanEnd];

  const count = Math.min(28, Math.max(4, Math.round((end - start) / 500)));
  const width = (end - start) / count;
  const slices = Array.from({ length: count }, () => ({ ops: 0, ms: 0, busyMs: 0 }));
  for (const b of batches) {
    const busyMs = b.endMs - b.startMs;
    const last = Math.min(count - 1, Math.floor((b.endMs - start) / width));
    for (let i = Math.max(0, Math.floor((b.startMs - start) / width)); i <= last; i++) {
      const overlap = Math.min(b.endMs, start + (i + 1) * width) - Math.max(b.startMs, start + i * width);
      if (overlap <= 0) continue;
      const share = overlap / busyMs;
      slices[i].ops += b.intOps * share;
      slices[i].ms += b.intMs * share;
      slices[i].busyMs += overlap;
    }
  }
  return slices.map(({ ops, ms, busyMs }) => (ms > 0 ? Number(((ops / ms / 1e6) * (busyMs / width)).toFixed(2)) : 0));
}

/**
 * Throughput of a set of batches. Each thread's rate is its kernel speed times the share of time it was really busy,
 * and the total is the sum over threads, so perfect scaling on N threads reports exactly N.
 */
export function computeCpuStats({ batches, activeThreads, workloadId, durationSec, singleCoreRefScore = 0, clockTickMs = 0.1 }) {
  if (!batches || batches.length === 0) return emptyCpuStats(activeThreads);

  const byThread = new Map();
  for (const b of batches) {
    let t = byThread.get(b.threadId);
    if (!t) {
      t = { startMs: b.startMs, endMs: b.endMs, busyMs: 0, ops: [0, 0, 0], ms: [0, 0, 0], batches: [] };
      byThread.set(b.threadId, t);
    }
    t.startMs = Math.min(t.startMs, b.startMs);
    t.endMs = Math.max(t.endMs, b.endMs);
    t.busyMs += b.endMs - b.startMs;
    t.batches.push(b);
    RATE_KINDS.forEach((kind, k) => {
      t.ops[k] += b[kind.ops];
      t.ms[k] += b[kind.ms];
    });
  }
  const threads = [...byThread.values()];
  for (const t of threads) {
    t.duty = Math.min(1, t.busyMs / Math.max(0.001, t.endMs - t.startMs));
    t.rates = t.ops.map((ops, k) => (t.ms[k] > 0 ? (ops / t.ms[k]) * t.duty : 0));
    t.latencyNs = undisturbedLatencyNs(t.batches, clockTickMs);
  }
  const total = (k) => threads.reduce((sum, t) => sum + t.rates[k], 0);
  const intGops = total(0) / 1e6;
  const fpGflops = total(1) / 1e6;
  const simdGflops = total(2) / 1e6;
  const bvhMnodesSec = threads.reduce((sum, t) => sum + (t.latencyNs > 0 ? (1000 / t.latencyNs) * t.duty : 0), 0);
  const score = computeCpuScore({ intGops, fpGflops, simdGflops, bvhMnodesSec });
  const bucketsGops = gopsOverTime(batches, threads);

  const singleScore = activeThreads === 1 ? score : singleCoreRefScore;
  const multiScore = activeThreads > 1 || singleCoreRefScore > 0 ? score : 0;
  return {
    totalBatches: batches.length,
    activeThreads,
    durationSec,
    workloadId,
    intGops: Number(intGops.toFixed(2)),
    fpGflops: Number(fpGflops.toFixed(2)),
    simdGflops: Number(simdGflops.toFixed(2)),
    totalGops: Number(intGops.toFixed(2)),
    cacheLatencyNs: Number((threads.reduce((sum, t) => sum + t.latencyNs, 0) / threads.length).toFixed(1)),
    bvhMnodesSec: Number(bvhMnodesSec.toFixed(1)),
    cpuDutyPct: Number(((threads.reduce((sum, t) => sum + t.duty, 0) / activeThreads) * 100).toFixed(1)),
    stabilityPct: sustainedPct(bucketsGops),
    singleScore,
    multiScore,
    mpRatio: singleScore > 0 && multiScore > 0 ? Number((multiScore / singleScore).toFixed(2)) : activeThreads === 1 ? 1 : 0,
    score,
    bucketsGops,
    timelineGops: bucketsGops,
    perThreadGops: Array.from({ length: activeThreads }, (_, id) => Number(((byThread.get(id)?.rates[0] || 0) / 1e6).toFixed(2))),
  };
}

export class CpuBenchmarkEngine {
  constructor() {
    this.detectedCores = Math.max(1, Math.min(MAX_THREADS, Number(navigator.hardwareConcurrency) || 4));
    this.workers = [];
    this.mainThreadTimer = 0;
    this.mainThreadHost = null;
    this.executionBackend = 'workers_wasm';
    this._sessionGen = 0;
    this.session = null;
    this.idleThroughputRing = new Float64Array(80);
    this.idleHead = 0;
    this.idleCount = 0;
    this.liveThreadLoads = [];
    this.lastLiveSnapshot = this._createEmptySnapshot();
  }

  _createEmptySnapshot() {
    return { ...emptyCpuStats(this.detectedCores), workloadId: '', usedWasm: true, phaseLabel: 'READY', shortOverlayLabel: 'READY' };
  }

  resetIdleSnapshot() {
    this.lastLiveSnapshot = this._createEmptySnapshot();
    this.idleCount = 0;
    this.idleHead = 0;
  }

  _terminateWorkers() {
    clearTimeout(this.mainThreadTimer);
    this.mainThreadTimer = 0;
    this.workers.forEach((w) => w.terminate());
    this.workers = [];
  }

  pushTimelinePoint(gops) {
    this.idleThroughputRing[this.idleHead] = gops;
    this.idleHead = (this.idleHead + 1) % this.idleThroughputRing.length;
    if (this.idleCount < this.idleThroughputRing.length) this.idleCount++;
  }

  getTimelineOrdered() {
    const out = new Float64Array(this.idleCount);
    const cap = this.idleThroughputRing.length;
    const start = (this.idleHead - this.idleCount + cap) % cap;
    for (let i = 0; i < this.idleCount; i++) {
      out[i] = this.idleThroughputRing[(start + i) % cap];
    }
    return out;
  }

  /** Sends one message to every worker and waits for all replies of the given type. */
  _askAll(workers, message, replyType, timeoutMs) {
    const replies = workers.map(
      (worker, threadId) =>
        new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => data.type === replyType && resolve(data);
          worker.onerror = () => reject(new Error('Worker blocked or crashed'));
          worker.postMessage({ ...message, threadId });
        })
    );
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Worker timeout')), timeoutMs);
    });
    return Promise.race([Promise.all(replies), timeout]).finally(() => clearTimeout(timer));
  }

  /** Starts and warms up a full set of workers, or returns null when this page may not use this kind of worker. */
  async _spawnWorkerPool(workerUrl, count, readyTimeoutMs) {
    const created = [];
    try {
      for (let t = 0; t < count; t++) created.push(new Worker(workerUrl));
      const ready = await this._askAll(created, { type: 'init', wasmBytes, simdBytes }, 'ready', readyTimeoutMs);
      await this._askAll(created, { type: 'warm' }, 'warmed', 15000);
      return {
        workers: created,
        usedWasm: ready.every((r) => r.usedWasm),
        usedSimd: ready.every((r) => r.usedSimd),
        clockTickMs: Math.max(...ready.map((r) => r.clockTickMs)),
      };
    } catch {
      created.forEach((w) => w.terminate());
      return null;
    }
  }

  async _createPool(count) {
    const source = buildWorkerSource();
    const blobUrl = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
    const pool = await this._spawnWorkerPool(blobUrl, count, 5000);
    URL.revokeObjectURL(blobUrl);
    return pool || this._spawnWorkerPool(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`, count, 3000);
  }

  async startSession({ workloadId = 'multi', threadCount = this.detectedCores, durationSec = 20, isContention = false }) {
    this.stopSession(true);
    const myGen = this._sessionGen;

    const requested = Math.max(1, Math.min(MAX_THREADS, Math.round(threadCount || this.detectedCores)));
    const isSingle = !isContention && workloadId === 'single';
    let spawnCount = isSingle ? 1 : isContention ? Math.min(requested, this.detectedCores) : requested;

    const pool = await this._createPool(spawnCount);
    if (myGen !== this._sessionGen) {
      pool?.workers.forEach((w) => w.terminate());
      return { aborted: true };
    }

    let support = pool;
    if (pool) {
      this.workers = pool.workers;
      this.executionBackend = pool.usedWasm ? 'workers_wasm' : 'workers_js';
    } else {
      spawnCount = 1;
      this.mainThreadHost = createKernelHost();
      support = await this.mainThreadHost.init(wasmBytes, simdBytes, 0);
      if (myGen !== this._sessionGen) return { aborted: true };
      this.executionBackend = 'sandbox_1t';
    }

    this.idleCount = 0;
    this.idleHead = 0;
    this.liveThreadLoads = new Array(spawnCount).fill(0);
    const twoPhase = !isContention && workloadId === 'suite' && spawnCount > 1;
    this.session = {
      active: true,
      isContention,
      usingMainThreadFallback: !pool,
      usedWasm: support.usedWasm,
      usedSimd: support.usedSimd,
      clockTickMs: support.clockTickMs,
      executionBackend: this.executionBackend,
      workloadId,
      spawnCount,
      durationSec,
      phase1Sec: twoPhase ? Math.max(4, Math.round(durationSec * 0.35)) : 0,
      phase: twoPhase ? 'single_phase' : 'main',
      startMs: absoluteNow(),
      multiStartMs: 0,
      batches: [],
      singleResult: null,
      lastLiveMs: 0,
      liveGops: [],
      lastBatchEndMs: [],
      stalled: false,
      done: false,
    };

    if (!pool) {
      this._scheduleMainThreadSlice();
    } else {
      for (const worker of this.workers) worker.onmessage = ({ data }) => this._handleBatch(data);
      this.workers.slice(0, twoPhase ? 1 : spawnCount).forEach((worker) => worker.postMessage({ type: 'start' }));
    }
    return { aborted: false, spawnCount, usedWasm: support.usedWasm };
  }

  _scheduleMainThreadSlice() {
    const s = this.session;
    this.mainThreadTimer = setTimeout(() => {
      if (this.session !== s || !s.active) return;
      const seed = ((s.batches.length + 1) * 2654435761 + 97531) >>> 0;
      this._handleBatch({ type: 'batch', threadId: 0, ...this.mainThreadHost.runBatch(seed, s.isContention ? 0.12 : 0.25, MAIN_THREAD_CHASE_MS) });
      if (s.active) this._scheduleMainThreadSlice();
    }, s.isContention ? 14 : 6);
  }

  _handleBatch(batch) {
    const s = this.session;
    if (!s || !s.active || batch.type !== 'batch') return;
    s.batches.push(batch);
    // Workers never pause on their own, so a gap or batch this long means the device slept or the browser froze them.
    if (batch.endMs - (s.lastBatchEndMs[batch.threadId] ?? batch.startMs) > STALL_MS) s.stalled = true;
    s.lastBatchEndMs[batch.threadId] = batch.endMs;
    this.liveThreadLoads[batch.threadId] = Number((batch.intOps / Math.max(0.5, batch.intMs) / 1e6).toFixed(2));
    this._advance();
  }

  _phaseStats(s, single) {
    const batches = s.batches.filter((b) => (single ? b.endMs <= s.multiStartMs : b.startMs >= s.multiStartMs));
    return computeCpuStats({
      batches,
      activeThreads: single ? 1 : s.spawnCount,
      workloadId: single ? 'single' : s.workloadId,
      durationSec: single ? s.phase1Sec : s.durationSec,
      singleCoreRefScore: s.singleResult ? s.singleResult.score : 0,
      clockTickMs: s.clockTickMs,
    });
  }

  /** Moves to the all-core phase or ends the session when its time is up. */
  _advance() {
    const s = this.session;
    const now = absoluteNow();
    if (s.phase === 'single_phase' && now - s.startMs >= s.phase1Sec * 1000 && s.batches.length > 0) {
      s.phase = 'multi_phase';
      s.multiStartMs = now;
      s.liveGops = [];
      s.singleResult = this._phaseStats(s, true);
      this.workers.slice(1).forEach((worker) => worker.postMessage({ type: 'start' }));
    }
    if (!s.isContention && s.phase !== 'single_phase' && now - s.startMs >= s.durationSec * 1000) {
      s.done = true;
      s.active = false;
      this._terminateWorkers();
    }
  }

  _phaseLabel(s, threads) {
    const engine = s.usedWasm ? 'WASM' : 'JS32';
    if (s.usingMainThreadFallback) return `SANDBOX 1T ${engine}`;
    if (s.phase === 'single_phase') return `PHASE 1/2 · 1T ${engine}`;
    if (s.phase === 'multi_phase') return `PHASE 2/2 · ${threads}T ${engine}`;
    return s.workloadId === 'soak' ? `CPU SOAK · ${threads}T ${engine}` : `${threads}T ${s.usedWasm ? 'WEBASSEMBLY' : 'JS FALLBACK'}`;
  }

  getProgressState() {
    const s = this.session;
    if (!s) return null;
    if (s.active) this._advance();
    const now = absoluteNow();
    const elapsedSec = (now - s.startMs) / 1000;
    const activeThreads = s.phase === 'single_phase' ? 1 : s.spawnCount;

    if (s.active && now - s.lastLiveMs >= LIVE_UPDATE_MS) {
      const recent = s.batches.slice(-activeThreads * 5).filter((b) => b.startMs >= s.multiStartMs);
      if (recent.length > 0) {
        s.lastLiveMs = now;
        const live = computeCpuStats({
          batches: recent,
          activeThreads,
          workloadId: s.workloadId,
          durationSec: elapsedSec,
          singleCoreRefScore: s.singleResult ? s.singleResult.score : 0,
          clockTickMs: s.clockTickMs,
        });
        this.pushTimelinePoint(live.intGops);
        s.liveGops.push(live.intGops);
        live.stabilityPct = s.liveGops.length >= 8 ? sustainedPct(s.liveGops) : null;
        this.lastLiveSnapshot = { ...live, usedWasm: s.usedWasm, executionBackend: s.executionBackend };
      }
    }
    // The first batches take a moment, so the labels cannot wait for them.
    this.lastLiveSnapshot.phaseLabel = this._phaseLabel(s, activeThreads);
    this.lastLiveSnapshot.shortOverlayLabel = s.usingMainThreadFallback
      ? `1T ${s.usedWasm ? 'WASM' : 'JS32'} SANDBOX`
      : `${(CPU_WORKLOADS[s.workloadId] || CPU_WORKLOADS.multi).shortName} · ${activeThreads}T`;

    return {
      progress: Math.min(1, elapsedSec / s.durationSec),
      elapsedSec,
      remainingSec: Math.max(0, s.durationSec - elapsedSec),
      done: s.done,
      stalled: Boolean(s.stalled),
      usedWasm: s.usedWasm,
      usingMainThreadFallback: s.usingMainThreadFallback,
      live: this.lastLiveSnapshot,
      threadLoads: this.liveThreadLoads,
    };
  }

  /**
   * Ends the session and returns its final statistics. `windowMs` keeps only batches inside [from, to] in absolute
   * time, so a combined test scores the CPU over exactly the period the GPU was measured.
   */
  finishSession(windowMs = null) {
    const s = this.session;
    if (!s) return null;
    this._sessionGen++;
    this._terminateWorkers();
    this.session = null;

    const [from, to] = windowMs || [0, s.startMs + s.durationSec * 1000];
    const inWindow = s.batches.filter((b) => b.startMs >= from && b.endMs <= to);
    if (inWindow.length > 0) s.batches = inWindow;

    const stats = this._phaseStats(s, false);
    if (s.workloadId === 'suite') {
      const single = s.singleResult || stats;
      stats.singleScore = single.score;
      stats.multiScore = stats.score;
      stats.mpRatio = single.score > 0 ? Number((stats.score / single.score).toFixed(2)) : 0;
      stats.cacheLatency1tNs = single.cacheLatencyNs;
    }
    return {
      ...stats,
      executionBackend: s.executionBackend,
      usedWasm: s.usedWasm,
      usedSimd: s.usedSimd,
      sandboxSingleThread: s.usingMainThreadFallback,
    };
  }

  stopSession(aborted = true) {
    this._sessionGen++;
    this._terminateWorkers();
    if (aborted) this.session = null;
  }
}
