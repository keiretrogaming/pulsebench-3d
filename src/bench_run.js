import { SOC_WORKLOADS } from './cpu_bench.js';
import { parseBrowser, readPowerState } from './environment.js';
import { estimateRefreshHz, sustainedPct } from './frame_stats.js';
import { LOOP_FRAMES, computeUncappedStats, runUncappedGpu } from './gpu_runner.js';
import { aggregatePasses } from './passes.js';
import { computeGpuScore } from './scoring.js';
import { createCpuRunRecord, createGpuRunRecord, createSocRunRecord } from './telemetry.js';
import { BENCH_VERSION } from './version.js';

const WARMUP_POSES = 30;
const CAMERA_LOOP_SEC = 15;
const REFRESH_SAMPLE_MS = 500;
const LIVE_3D_INTERVAL_MS = 1000 / 15;

export class RunStopped extends Error {
  /** @param {'user'|'hidden'|'context-lost'|'no-data'|'stalled'} reason */
  constructor(reason) {
    super(`Benchmark stopped: ${reason}`);
    this.reason = reason;
  }
}

export function resolveSocThreads(socWorkloadId, detectedCores) {
  const { cpuThreads } = SOC_WORKLOADS[socWorkloadId] || SOC_WORKLOADS.emu_balanced;
  return cpuThreads > 0 ? Math.min(cpuThreads, detectedCores) : detectedCores;
}

/**
 * One complete benchmark. Each pass is cooldown → warm-up → measurement, and the result is the median pass plus the
 * spread between passes. `state` always describes the current moment for the display.
 */
export class BenchmarkRun {
  constructor({ scene, cpuEngine, telemetry, config, nav = navigator, nextFrame = (cb) => requestAnimationFrame(cb), yieldTask }) {
    Object.assign(this, { scene, cpuEngine, telemetry, config, nav, nextFrame, yieldTask });
    this.environment = { benchVersion: BENCH_VERSION, refreshHz: 0 };
    this.state = { phase: 'cooldown', pass: 1, passes: config.passes, progress: 0, remainingSec: 0, elapsedSec: 0, expectedFps: 0, gpu: null, cpu: null };
    this.stopReason = null;
    this.cpuThreads = 0;
  }

  stop(reason) {
    if (this.stopReason) return;
    this.stopReason = reason;
    this.cpuEngine.stopSession(true);
    this.telemetry.abortBenchmark();
    this._rejectFrame?.(new RunStopped(reason));
  }

  async execute() {
    const { suiteMode, passes } = this.config;
    try {
      const powerBefore = await this._readEnvironment();
      this._checkStopped();
      const records = [];
      for (let pass = 1; pass <= passes; pass++) {
        this.state.pass = pass;
        await this._cooldown();
        const record = await (suiteMode === 'cpu' ? this._cpuPass() : this._gpuPass(suiteMode === 'soc'));
        if (!(record.score > 0)) throw new RunStopped('no-data');
        records.push(record);
      }
      const thumbnail = this.cpuThumbnail ?? this.scene.captureSnapshot(720);
      const powerAfter = await readPowerState(this.nav);
      const powerSource = powerAfter.source === powerBefore.source ? powerBefore.source : 'mixed';
      return { ...aggregatePasses(records), thumbnail, powerSource };
    } finally {
      this.cpuEngine.stopSession(true);
      this.telemetry.abortBenchmark();
      this.scene.setThermalLoad(0);
      this.scene.setBenchmarkActive(false);
    }
  }

  async _readEnvironment() {
    const browser = parseBrowser(this.nav);
    const power = await readPowerState(this.nav);
    Object.assign(this.environment, {
      browserName: browser.name, browserMajor: browser.major, powerSource: power.source, batteryPct: power.pct,
    });
    return power;
  }

  _checkStopped() {
    if (this.stopReason) throw new RunStopped(this.stopReason);
  }

  /** Waits for the next display frame. Rejects at once when stopped, because a hidden tab gets no more frames. */
  _frame() {
    this._checkStopped();
    return new Promise((resolve, reject) => {
      this._rejectFrame = reject;
      this.nextFrame(resolve);
    });
  }

  /** `leftSec` is the time left in this pass, cooldown included. */
  _progress(phase, leftSec, elapsedSec = 0) {
    const { durationSec, cooldownSec, passes } = this.config;
    const passSec = cooldownSec + (this.measureSec || durationSec);
    const remainingSec = Math.max(0, leftSec) + (passes - this.state.pass) * passSec;
    const progress = Math.min(1, 1 - remainingSec / Math.max(0.001, passes * passSec));
    Object.assign(this.state, { phase, remainingSec, elapsedSec, progress: Math.max(this.state.progress, progress) });
  }

  /** Lets the chip settle with nothing drawing. The first cooldown also measures the display's refresh rate. */
  async _cooldown() {
    const { cooldownSec, durationSec } = this.config;
    const waitMs = Math.max(cooldownSec * 1000, this.environment.refreshHz ? 0 : REFRESH_SAMPLE_MS);
    const deltas = [];
    const startMs = await this._frame();
    for (let last = startMs; last - startMs < waitMs; ) {
      this._progress('cooldown', (waitMs - (last - startMs)) / 1000 + durationSec);
      const now = await this._frame();
      deltas.push(now - last);
      last = now;
    }
    this.environment.refreshHz ||= estimateRefreshHz(deltas);
  }

  async _cpuPass() {
    const { cpuWorkloadId, cpuThreads, cpuViewportMode, durationSec, customCpuName } = this.config;
    const live3d = cpuViewportMode === 'live15';
    if (this.cpuThumbnail === undefined) {
      this.scene.setThermalLoad(0.75);
      this.scene.update(0.016);
      this.cpuThumbnail = this.scene.captureSnapshot(720);
    }
    this._progress('warmup', durationSec);
    if (live3d) this.scene.setBenchmarkActive(true);
    await this._startCpu({ workloadId: cpuWorkloadId, threadCount: cpuWorkloadId === 'single' ? 1 : cpuThreads, durationSec, isContention: false });

    let last3dMs = 0;
    for (;;) {
      const now = await this._frame();
      const cpu = this.cpuEngine.getProgressState();
      this.state.cpu = cpu;
      this._progress('measure', cpu.remainingSec, cpu.elapsedSec);
      if (cpu.stalled) throw new RunStopped('stalled');
      if (cpu.done) break;
      if (live3d && now - last3dMs >= LIVE_3D_INTERVAL_MS) {
        last3dMs = now;
        this.scene.update(LIVE_3D_INTERVAL_MS / 1000, cpu.elapsedSec);
      } else if (!live3d) {
        // Waking up less often leaves the main thread's core to the workers.
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
    }
    return createCpuRunRecord({
      cpuStats: this.cpuEngine.finishSession(),
      workloadId: cpuWorkloadId,
      durationSec,
      detectedCores: this.cpuEngine.detectedCores,
      viewportMode: cpuViewportMode,
      gpu: this.scene.getRenderStats().gpu,
      customChipName: customCpuName,
      environment: { ...this.environment },
    });
  }

  async _startCpu(options) {
    const started = await this.cpuEngine.startSession(options);
    this._checkStopped();
    this.cpuThreads = started.spawnCount;
  }

  async _gpuPass(withCpu) {
    const { config, scene } = this;
    const { durationSec, testMode, socWorkloadId } = config;
    scene.setThermalLoad(0.85);
    scene.setBenchmarkActive(true);
    this._progress('warmup', durationSec);

    if (withCpu) {
      const threadCount = resolveSocThreads(socWorkloadId, this.cpuEngine.detectedCores);
      await this._startCpu({ workloadId: 'multi', threadCount, durationSec, isContention: true });
    }

    const view = scene.getRenderStats();
    const setup = {
      workloadId: withCpu ? (SOC_WORKLOADS[socWorkloadId] || SOC_WORKLOADS.emu_balanced).gpuWorkload : config.gpuWorkloadId,
      tierId: config.tierId,
      durationSec,
      renderWidth: view.width,
      renderHeight: view.height,
      resMode: config.resMode,
      resScale: config.resScale,
      resClamped: view.resClamped,
      gpu: view.gpu,
      customGpuName: config.customGpuName,
      environment: { ...this.environment },
    };
    const { record, windowMs } = await (testMode === 'uncapped' ? this._uncapped(setup) : this._onscreen(setup));
    if (!withCpu) return record;
    if (this.cpuEngine.getProgressState().stalled) throw new RunStopped('stalled');
    const cpuStats = this.cpuEngine.finishSession(windowMs.map((ms) => performance.timeOrigin + ms));
    return createSocRunRecord({ gpuRun: record, cpuStats, socWorkloadId });
  }

  /** An uncapped pass always finishes its camera loop, so a slow GPU needs longer than the chosen time. */
  _expectLoops(fps) {
    const loopSec = LOOP_FRAMES / fps;
    this.measureSec = Math.max(1, Math.ceil(this.config.durationSec / loopSec)) * loopSec;
  }

  async _uncapped(setup) {
    const { scene } = this;
    const result = await runUncappedGpu({
      gl: scene.renderer.getContext(),
      renderFrame: (tSec, present) => scene.update(0, tSec, present),
      durationSec: setup.durationSec,
      shouldStop: () => Boolean(this.stopReason),
      yieldTask: this.yieldTask,
      onWarmup: ({ frameMs, framesLeft }) => {
        this.state.expectedFps = 1000 / frameMs;
        this._expectLoops(1000 / frameMs);
        this._progress('warmup', this.measureSec + (framesLeft * frameMs) / 1000);
      },
      onProgress: ({ frame, elapsedMs, frameMs, fps, gpuMs, loopMs, tSec }) => {
        this.telemetry.pushGraphFrame(gpuMs ?? frameMs);
        if (fps > 0) this._expectLoops(fps);
        this._progress('measure', this.measureSec - elapsedMs / 1000, tSec);
        this.state.gpu = {
          avgFps: fps, avgMs: fps > 0 ? 1000 / fps : 0, gpuMs,
          score: computeGpuScore({ ...setup, avgFps: fps }),
          stabilityPct: frame % LOOP_FRAMES === 0 ? sustainedPct(loopMs.map((ms) => 1 / ms)) : this.state.gpu?.stabilityPct ?? null,
        };
        if (this.cpuThreads > 0 && frame % 30 === 0) this.state.cpu = this.cpuEngine.getProgressState();
      },
    });
    if (!result.ok) throw new RunStopped(result.reason === 'stopped' ? this.stopReason : result.reason);
    return {
      record: createGpuRunRecord({ setup, stats: computeUncappedStats(result, setup), testMode: 'uncapped' }),
      windowMs: [result.startMs, result.startMs + result.elapsedMs],
    };
  }

  async _onscreen(setup) {
    const { scene, telemetry } = this;
    for (let i = 0; i < WARMUP_POSES; i++) {
      await this._frame();
      scene.update(0, (i / WARMUP_POSES) * CAMERA_LOOP_SEC);
    }
    let last = await this._frame();
    telemetry.startBenchmark(setup, last);
    for (;;) {
      const now = await this._frame();
      if (scene.isContextLost()) throw new RunStopped('context-lost');
      const step = telemetry.recordBenchmarkFrame(now, now - last);
      last = now;
      if (step.interrupted) throw new RunStopped('stalled');
      this._progress(step.inWarmup ? 'warmup' : 'measure', step.remainingSec, step.elapsedSec);
      this.state.gpu = telemetry.getLiveMetricsThrottled(now);
      if (this.cpuThreads > 0) this.state.cpu = this.cpuEngine.getProgressState();
      if (step.done) break;
      scene.update(0, step.elapsedSec);
    }
    const startMs = telemetry.session.measureStartMs;
    return { record: telemetry.finishBenchmark(), windowMs: [startMs, startMs + setup.durationSec * 1000] };
  }
}
