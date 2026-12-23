import { BenchmarkRun, RunStopped, resolveSocThreads } from './bench_run.js';
import {
  CPU_WORKLOADS,
  CpuBenchmarkEngine,
  MAX_THREADS,
  SOC_WORKLOADS,
} from './cpu_bench.js';
import { idleFrameIntervalMs } from './idle_policy.js';
import { describeConditions, formatMetric, formatValue, getCompareRows, getRunMetrics, getRunNotices, isPresetTooHeavy } from './metrics.js';
import {
  LOAD_TIERS,
  RESOLUTION_MODES,
  SiliconVaultScene,
  WORKLOADS,
} from './scene.js';
import {
  renderComparisonScorecardPng,
  renderSingleScorecardPng,
  triggerPngDownload,
} from './scorecard.js';
import {
  MAX_SAVED_RUNS,
  STORAGE_KEY,
  TelemetryEngine,
  checkCompareParity,
  createSampleComparisonRuns,
  formatRunResolutionTag,
  getRunSuiteMode,
  loadSavedRuns,
  mergeImportedRuns,
  saveRuns,
} from './telemetry.js';
import { BENCH_VERSION } from './version.js';

function $(id) {
  return document.getElementById(id);
}

const TOUR_STORAGE_KEY = 'pulsebench_suite_tour_v3';
const CHIP_NAME_KEYS = { gpu: 'pulsebench3d_custom_gpu_v1', cpu: 'pulsebench3d_custom_cpu_v1' };
const COOLDOWN_SEC = 10;
const MAX_UNSAVED_RUNS = 10;

const STOP_MESSAGES = {
  user: 'Benchmark stopped',
  hidden: 'Benchmark stopped: keep this tab visible until it finishes',
  'context-lost': 'Benchmark stopped: the browser reset the graphics driver. No score was recorded. Try a lighter preset if it happens again',
  'no-data': 'No score: this device did not finish enough work in the time given. Choose a longer pass or a lighter preset',
  stalled: 'Benchmark stopped: the page froze for over 2.5 seconds. Keep the tab visible and run it again',
};

const TEST_MODE_UI = {
  uncapped: {
    label: 'Uncapped',
    desc: 'Draws the same frames on every device, off-screen, as fast as the GPU can. Best for comparing GPUs. No 1% lows, because nothing waits for the display.',
  },
  onscreen: {
    label: 'On-screen',
    desc: 'Shows every frame. Measures 1% lows and jitter as you would see them, but FPS cannot go above your display refresh rate.',
  },
};

const TIER_UI_META = {
  lite: {
    short: 'Lite',
    summary: 'Lite · 0.7M triangles + fast AO',
    cpuSummary: 'Lite · Fast 3D Fixture Preview',
    desc: 'For older phones and software WebGL: about 0.7M triangles per frame, 1K shadows, 10-sample AO.',
  },
  standard: {
    short: 'Std',
    summary: 'Standard · 3.1M triangles + SSR',
    cpuSummary: 'Standard · 2K Shadows + 18-Step SSR',
    desc: 'For midrange handhelds and phones: about 3.1M triangles per frame, 2K shadows, 18-step SSR, depth of field.',
  },
  heavy: {
    short: 'Heavy',
    summary: 'Heavy · 17.4M triangles + SSR + AO',
    cpuSummary: 'Heavy · High-Density LGA Pins & Micro-Fins',
    desc: 'Default, for flagship phones, handhelds and laptops: about 17.4M triangles per frame, 2K+1K shadows, 2-ray SSR, 30-sample AO.',
  },
  extreme: {
    short: 'Extreme',
    summary: 'Extreme · 44.9M triangles + 4K shadows',
    cpuSummary: 'Extreme · Maximum 4K Macro Metrology Detail',
    desc: 'For desktop GPUs: about 44.9M triangles per frame, 4K+2K shadows, 2K reflection, 74-step 3-ray SSR.',
  },
};

const RES_UI_META = {
  '720p':
    'Always renders 1280×720 (0.92M pixels), whatever your screen size. For slower devices.',
  '1080p':
    'Always renders 1920×1080 (2.07M pixels), whatever your screen size. Recommended for comparing devices.',
  '1440p':
    'Always renders 2560×1440 (3.69M pixels), whatever your screen size. Heavier on pixel work.',
  '4k':
    'Always renders 3840×2160 (8.29M pixels), whatever your screen size. For fast desktop GPUs.',
  native:
    'Renders at your window size, so results only compare with the same window on the same device.',
};

const SUITE_WORKLOAD_PILLS = {
  gpu: [
    { id: 'silicon', full: 'Geometry Stress', short: 'Geometry' },
    { id: 'shader', full: 'ALU / Raymarch', short: 'ALU / SSR' },
    { id: 'combined', full: 'Extreme Combined', short: 'Combined' },
    { id: 'soak', full: 'Thermal Soak', short: 'Soak' },
  ],
  cpu: [
    { id: 'single', full: 'Single-Core', short: '1-Core' },
    { id: 'multi', full: 'Multi-Core', short: 'Multi' },
    { id: 'suite', full: '1T + Multi Suite', short: '1T+Multi' },
    { id: 'soak', full: 'Thermal Soak', short: 'Soak' },
  ],
  soc: [
    { id: 'emu_light', full: 'Light Emu (2T+GPU)', short: '2T+GPU' },
    { id: 'emu_balanced', full: 'Balanced (4T+GPU)', short: '4T+GPU' },
    { id: 'torture_max', full: 'Max Package (nT+GPU)', short: 'Max+GPU' },
    { id: 'soc_soak', full: 'SoC Thermal Soak', short: 'Soak' },
  ],
};

const TOUR_STEPS = [
  {
    targetId: 'suite-switcher',
    openPopover: false,
    title: 'GPU, CPU and combined tests',
    body: '<strong>GPU</strong> renders a 3D scene. <strong>CPU</strong> runs WebAssembly math with the 3D view paused. <strong>SoC</strong> runs both at once, to show how they share power and heat.',
  },
  {
    targetId: 'config-popover',
    openPopover: true,
    title: 'Test settings',
    body: 'A fixed resolution makes every device draw the same pixels. <strong>Uncapped</strong> removes the display limit, <strong>On-screen</strong> adds 1% lows. Keep <strong>3 passes</strong> on to see how repeatable your result is.',
  },
  {
    targetId: 'telemetry-strip-box',
    openPopover: false,
    title: 'Only measured numbers',
    body: 'FPS, GPU time, CPU speed and memory latency are timed live. Browsers cannot read watts or temperature, so PulseBench never shows a guess for them.',
  },
  {
    targetId: 'top-actions-group',
    openPopover: false,
    title: 'Compare two runs',
    body: 'Save a run before and after a change, then compare them. Gaps smaller than the normal variation are marked <strong>within noise</strong>. Type in average watts to add FPS per watt.',
  },
];

class PulseBenchApp {
  constructor() {
    this.shell = $('app-shell');
    this.canvas = $('gl-canvas');
    this.oscCanvas = $('osc-canvas');
    this.oscCtx = this.oscCanvas.getContext('2d');
    this.compareCanvas = $('compare-canvas');
    this.compareCtx = this.compareCanvas.getContext('2d');
    this.resultChartCanvas = $('result-chart-canvas');
    this.resultChartCtx = this.resultChartCanvas.getContext('2d');

    this.stageMaximized = false;
    this._iframeFixedHeight = false;
    this._lockedIframeH = 0;
    this._syncShellSize(true);

    this.scene = new SiliconVaultScene(this.canvas);
    this.hasGpuTimer = Boolean(this.scene.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2'));
    this.telemetry = new TelemetryEngine();
    this.cpuEngine = new CpuBenchmarkEngine();

    this.savedRuns = loadSavedRuns();
    this.latestRun = this.savedRuns.find((r) => !r.isSample) || null;
    this.pendingResultRun = null; // the run shown in the results window
    this.unsavedRuns = []; // finished since the page loaded and not in the library, newest first
    this.resultChartMode = 'primary';

    this.compareFilterMode = 'all';
    this.selectedCompareIdA = '';
    this.selectedCompareIdB = '';

    // Suite state: 'gpu' | 'cpu' | 'soc'
    this.suiteMode = 'gpu';
    this.gpuWorkloadId = 'combined';
    this.cpuWorkloadId = 'suite';
    this.socWorkloadId = 'emu_balanced';

    this.cpuThreadsSetting = 0; // 0 = Auto (navigator.hardwareConcurrency)
    this.cpuViewportMode = 'lock0'; // 'lock0' (3D paused) | 'live15' (15 FPS 3D)
    this.activeRun = null; // the BenchmarkRun in progress, whatever its type
    this.testMode = 'uncapped'; // 'uncapped' | 'onscreen'
    this.passesSetting = 3;
    this.cooldownSec = COOLDOWN_SEC;

    this.tierId = this.scene.tierId;
    this.resMode = this.scene.resMode; // '1080p' default
    this.resScale = 1.0;
    this.benchDurationSec = 30;
    this.soakDurationSec = 180;
    this.brollMode = false;
    this.brollShowFps = false;
    this.popoverOpen = false;
    this.customChipNames = { gpu: this._loadChipName('gpu'), cpu: this._loadChipName('cpu') };

    this.tourActive = false;
    this.tourStep = 0;

    this.lastInputMs = performance.now();
    this.toastTimer = null;
    this._contextStopMs = -Infinity;
    this._runStartMs = 0;
    this._storageFailed = false;

    this.scene.onUserOrbit = () => this._syncCameraPresetUI();
    this.scene.onContextLost = () => {
      if (this.activeRun) this.activeRun.stop('context-lost');
      else if (performance.now() - this._contextStopMs > 8000) this._showToast('The browser reset the graphics driver. Restoring the 3D view…');
    };

    this._initUI();
    this._applySuiteModeUI();
    this._syncPopoverState();
    this._syncCameraPresetUI();
    this._updateHardwareStrip();
    this._updateSavedBadge();
    this._handleViewportChange(true);
    this._startLoop();

    if (!this._hasSeenTour()) {
      setTimeout(() => {
        if (!this._isBenchmarkRunning() && !this.tourActive) {
          this._startTour(0);
        }
      }, 360);
    }
  }

  _isBenchmarkRunning() {
    return Boolean(this.activeRun);
  }

  _getActiveWorkloadId() {
    if (this.suiteMode === 'cpu') return this.cpuWorkloadId;
    if (this.suiteMode === 'soc') return this.socWorkloadId;
    return this.gpuWorkloadId;
  }

  _isSoakWorkload() {
    const id = this._getActiveWorkloadId();
    return id === 'soak' || id === 'soc_soak';
  }

  _getResolvedCpuThreads() {
    return this.cpuThreadsSetting > 0 ? this.cpuThreadsSetting : this.cpuEngine.detectedCores;
  }

  /** The CPU test and the GPU tests each remember their own chip name, so one never shows up as the other. */
  _loadChipName(kind) {
    try {
      return sessionStorage.getItem(CHIP_NAME_KEYS[kind]) || '';
    } catch {
      return '';
    }
  }

  _saveChipName(kind, name) {
    this.customChipNames[kind] = name.trim();
    try {
      sessionStorage.setItem(CHIP_NAME_KEYS[kind], this.customChipNames[kind]);
    } catch {
      // Restricted storage: the name still applies until the page closes.
    }
  }

  _getDisplayGpuName(statsGpu) {
    return this.customChipNames.gpu || statsGpu.cleanRenderer;
  }

  _getPasses() {
    return this._isSoakWorkload() ? 1 : this.passesSetting;
  }

  _hasSeenTour() {
    if (typeof window.name === 'string' && window.name.includes('pb_tour_seen=1')) {
      return true;
    }
    if (this.savedRuns && this.savedRuns.length > 0) {
      return true;
    }
    try {
      return localStorage.getItem(TOUR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  _markTourSeen() {
    try {
      if (typeof window.name === 'string' && !window.name.includes('pb_tour_seen=1')) {
        window.name = (window.name ? window.name + ';' : '') + 'pb_tour_seen=1';
      }
    } catch {
      // Ignore
    }
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, '1');
    } catch {
      // Ignore restricted storage
    }
  }

  _isEmbeddedIframe() {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }

  _isNativeFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  _getIframeFloorHeight(winW, winH) {
    const scrShort = Math.min(window.screen?.availWidth || 900, window.screen?.availHeight || 900);
    const isRotatedPhone = scrShort < 580 && winW > winH;
    return isRotatedPhone ? 340 : winW < 680 ? 540 : 600;
  }

  _getDesiredMaximizedHeight() {
    return Math.max(780, Math.min(1080, (window.screen?.availHeight || 960) - 72));
  }

  _syncShellSize(forceRecalc = false) {
    if (!this.shell) return;
    const vv = window.visualViewport;
    const winW = Math.round((vv && vv.width) || window.innerWidth || 960);
    const winH = Math.round((vv && vv.height) || window.innerHeight || 640);
    const inIframe = this._isEmbeddedIframe();
    const isFs = this._isNativeFullscreen();
    const floorH = this._getIframeFloorHeight(winW, winH);

    let targetH;
    if (!inIframe || isFs) {
      targetH = Math.max(260, winH);
    } else if (this.stageMaximized && !this._iframeFixedHeight) {
      const maxAvail = this._getDesiredMaximizedHeight();
      targetH = Math.max(maxAvail, winH > 240 ? winH : 0);
    } else {
      const restoring = Boolean(this._restoringUntilMs && performance.now() < this._restoringUntilMs);
      if (!restoring && (forceRecalc || this._lockedIframeH === 0 || Math.abs(winH - this._lockedIframeH) > 18)) {
        this._lockedIframeH = winH >= floorH ? winH : floorH;
      }
      targetH = Math.max(floorH, this._lockedIframeH || floorH);
    }

    this.shell.style.height = `${targetH}px`;
    const isShortLandscape = targetH <= 490 && winW >= 520;
    this.shell.classList.toggle('short-landscape', isShortLandscape);
    this._syncFullscreenIcon();
  }

  _handleViewportChange(force = false) {
    this._syncShellSize(force);
    if (this.scene) {
      this.scene.resize();
      this._updateHardwareStrip();
      this._syncPopoverState();
    }
    if (this.tourActive) {
      requestAnimationFrame(() => this._positionTourSpotlight());
    }
    if (this.pendingResultRun && $('result-modal').classList.contains('open')) {
      this._drawResultChart(this.pendingResultRun);
    }
    if ($('compare-modal').classList.contains('open')) {
      const { runA, runB } = this._getSelectedCompareRuns();
      if (runA && runB) this._drawCompareChart(runA, runB);
    }
  }

  _initUI() {
    let resizeRaf = 0;
    const onResize = () => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => this._handleViewportChange(false));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => {
      setTimeout(() => this._handleViewportChange(true), 90);
      setTimeout(() => this._handleViewportChange(true), 280);
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onResize);
    }
    document.addEventListener('fullscreenchange', () => this._handleViewportChange(true));
    document.addEventListener('webkitfullscreenchange', () => this._handleViewportChange(true));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.activeRun?.stop('hidden');
    });
    for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown']) {
      window.addEventListener(type, () => (this.lastInputMs = performance.now()), { capture: true, passive: true });
    }

    // Configure CPU Threads slider upper bound from detected hardware cores
    const maxSliderThreads = Math.max(16, Math.min(MAX_THREADS, this.cpuEngine.detectedCores * 2));
    const tSlider = $('cpu-threads-slider');
    tSlider.max = String(maxSliderThreads);
    tSlider.value = String(this.cpuEngine.detectedCores);

    // Top-Bar Suite Mode Switcher: [GPU | CPU | SoC]
    document.querySelectorAll('[data-suite-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        const mode = btn.getAttribute('data-suite-mode');
        this._setSuiteMode(mode);
      });
    });

    // Custom Config Popover Toggle & Outside Click Close
    const popBtn = $('btn-config-popover');
    const popEl = $('config-popover');
    popBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this._isBenchmarkRunning()) return;
      this._setPopoverOpen(!this.popoverOpen);
    });
    popEl.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('pointerdown', (e) => {
      if (this.popoverOpen && !this.tourActive && !popEl.contains(e.target) && !popBtn.contains(e.target)) {
        this._setPopoverOpen(false);
      }
      if (!$('picker-wrap-a').contains(e.target)) {
        $('picker-menu-a').classList.remove('open');
        $('picker-btn-a').setAttribute('aria-expanded', 'false');
      }
      if (!$('picker-wrap-b').contains(e.target)) {
        $('picker-menu-b').classList.remove('open');
        $('picker-btn-b').setAttribute('aria-expanded', 'false');
      }
    });

    document.querySelectorAll('[data-test-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this.testMode = btn.getAttribute('data-test-mode');
        this._syncPopoverState();
      });
    });
    document.querySelectorAll('[data-passes]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this.passesSetting = Number(btn.getAttribute('data-passes'));
        this._syncPopoverState();
      });
    });

    // Resolution selector
    document.querySelectorAll('[data-res-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this._applyResolutionMode(btn.getAttribute('data-res-mode'));
      });
    });

    // CPU Worker Thread quick-taps & slider
    document.querySelectorAll('[data-cpu-threads]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        const val = Number(btn.getAttribute('data-cpu-threads'));
        this.cpuThreadsSetting = val;
        this.cpuEngine.resetIdleSnapshot();
        $('cpu-threads-slider').value = String(this._getResolvedCpuThreads());
        this._syncPopoverState();
        this._updateHardwareStrip();
      });
    });
    tSlider.addEventListener('input', (e) => {
      if (this._isBenchmarkRunning()) return;
      this.cpuThreadsSetting = Math.max(1, Number(e.target.value) || 1);
      this.cpuEngine.resetIdleSnapshot();
      this._syncPopoverState();
      this._updateHardwareStrip();
    });

    // CPU viewport selector (Lab Lock or live 3D at 15 FPS)
    document.querySelectorAll('[data-cpu-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this.cpuViewportMode = btn.getAttribute('data-cpu-view') === 'live15' ? 'live15' : 'lock0';
        this._syncPopoverState();
        this._updateHardwareStrip();
        this._confirmChoice(
          this.cpuViewportMode === 'lock0'
            ? 'Lab Lock on: the 3D view stops drawing during CPU tests'
            : 'Live 3D on: the GPU draws at 15 FPS during CPU tests'
        );
      });
    });

    // Segmented Stress Tier buttons inside Popover
    document.querySelectorAll('[data-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this.tierId = btn.getAttribute('data-tier');
        this.scene.setTier(this.tierId);
        this._syncPopoverState();
        this._updateHardwareStrip();
        this._confirmChoice(`3D Detail / Stress Preset: ${LOAD_TIERS[this.tierId].label}`);
      });
    });

    // Native Resolution Scale quick-taps + fine slider
    document.querySelectorAll('[data-scale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this._applyResolutionScalePct(Number(btn.getAttribute('data-scale')));
      });
    });
    $('scale-slider').addEventListener('input', (e) => {
      if (this._isBenchmarkRunning()) return;
      this._applyResolutionScalePct(Number(e.target.value));
    });

    // Clickable Idle Camera Angle Presets
    document.querySelectorAll('[data-cam-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        this._selectCameraPreset(btn.getAttribute('data-cam-preset'));
      });
    });

    // Popover camera helpers
    $('btn-auto-sway').addEventListener('click', (e) => {
      const next = !this.scene.autoOrbit;
      this.scene.setAutoOrbit(next);
      e.currentTarget.textContent = next ? 'Auto-Sway: ON' : 'Auto-Sway: OFF';
    });
    $('btn-reset-cam').addEventListener('click', () => {
      if (!this._isBenchmarkRunning()) {
        this._selectCameraPreset('free', true);
      }
    });

    // Primary Run / Stop CTA
    $('btn-run').addEventListener('click', () => {
      if (this.tourActive) this._closeTour(true);
      // The second half of a double click lands on Stop, which nobody means.
      if (!this.activeRun) this._startBenchmark();
      else if (performance.now() - this._runStartMs > 500) this.activeRun.stop('user');
    });

    // Top Header Actions
    $('btn-compare').addEventListener('click', () => {
      if (this.tourActive) this._closeTour(true);
      this._openCompareModal();
    });
    $('btn-export-png').addEventListener('click', () => {
      if (this.tourActive) this._closeTour(true);
      this._exportQuickPng();
    });
    $('btn-hide-hud').addEventListener('click', () => {
      if (this.tourActive) this._closeTour(true);
      this._toggleBrollMode(true);
    });
    $('btn-tour').addEventListener('click', () => {
      if (this._isBenchmarkRunning()) return;
      if (this.tourActive) this._closeTour(true);
      else this._startTour(0);
    });
    $('btn-fullscreen').addEventListener('click', () => this._toggleFullscreen());

    // 4-Step Interactive Spotlight Tour Controls (Top + Bottom Skip Buttons)
    $('tour-skip').addEventListener('click', () => this._closeTour(true));
    if ($('tour-skip-bottom')) {
      $('tour-skip-bottom').addEventListener('click', () => this._closeTour(true));
    }
    $('tour-prev').addEventListener('click', () => {
      if (this.tourStep > 0) this._goToTourStep(this.tourStep - 1);
    });
    $('tour-next').addEventListener('click', () => {
      if (this.tourStep < TOUR_STEPS.length - 1) {
        this._goToTourStep(this.tourStep + 1);
      } else {
        this._closeTour(true);
      }
    });
    $('tour-overlay').addEventListener('click', (e) => {
      if (e.target === $('tour-overlay')) {
        this._closeTour(true);
      }
    });

    // B-Roll Floating Controls
    $('broll-show-hud').addEventListener('click', () => this._toggleBrollMode(false));
    $('broll-fps-toggle').addEventListener('click', (e) => {
      this.brollShowFps = !this.brollShowFps;
      document.body.classList.toggle('broll-show-fps', this.brollShowFps);
      e.currentTarget.classList.toggle('active', this.brollShowFps);
    });
    $('broll-cam-toggle').addEventListener('click', (e) => {
      const next = !this.scene.cinematicMode;
      this.scene.setCinematicMode(next);
      e.currentTarget.classList.toggle('active', next);
      e.currentTarget.textContent = next ? '5-Shot Cut: ON' : '5-Shot Cut: OFF';
    });

    let awakeTimer = null;
    this.canvas.addEventListener('pointerdown', () => {
      if (this.activeRun && this.suiteMode === 'cpu' && this.cpuViewportMode === 'lock0' && !this._pausedOrbitHintShown) {
        this._pausedOrbitHintShown = true;
        this._showToast('The 3D view is paused so it does not affect the CPU test. It returns when the test ends');
      }
      if (!this.brollMode) return;
      const el = $('broll-controls');
      el.classList.add('awake');
      clearTimeout(awakeTimer);
      awakeTimer = setTimeout(() => el.classList.remove('awake'), 2800);
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key !== 'Escape' && (typing || document.querySelector('.modal-backdrop.open'))) return;
      if (e.key === 'Escape') {
        if (this.tourActive) {
          this._closeTour(true);
          return;
        }
        if (this.popoverOpen) this._setPopoverOpen(false);
        if (this.brollMode) this._toggleBrollMode(false);
        this._closeModals();
      } else if (e.key === 'h' || e.key === 'H') {
        if (this.tourActive) this._closeTour(true);
        this._toggleBrollMode(!this.brollMode);
      } else if (e.key === 'f' || e.key === 'F') {
        this._toggleFullscreen();
      } else if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        if (!this._isBenchmarkRunning()) {
          if (this.tourActive) this._closeTour(true);
          else this._startTour(0);
        }
      } else if (e.key === 'r' || e.key === 'R' || e.key === '0') {
        if (!this._isBenchmarkRunning()) this._selectCameraPreset('free', e.key !== '0');
      } else if (/^[1-5]$/.test(e.key)) {
        if (!this._isBenchmarkRunning()) this._selectCameraPreset(`c${e.key}`);
      }
    });

    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY || this._storageFailed) return;
      this.savedRuns = loadSavedRuns(this.savedRuns);
      this._updateSavedBadge();
      if (!$('compare-modal').classList.contains('open')) return;
      this._populateCompareSelectors();
      this._renderCompareView();
      this._renderSavedList();
    });

    // Post-Run Result Modal bindings + Dual Chart tabs
    $('result-close').addEventListener('click', () => this._closeModals());
    $('result-save').addEventListener('click', () => this._savePendingRun());
    $('btn-rerun-uncapped').addEventListener('click', () => this._rerunUncapped());
    $('result-png').addEventListener('click', async () => {
      const run = this._applyResultFormEdits();
      if (!run) return;
      const url = await renderSingleScorecardPng(run, run.thumbnail);
      const slug = (run.label || 'pulsebench').replace(/[^a-z0-9]+/gi, '_').toLowerCase().slice(0, 36);
      triggerPngDownload(url, `pulsebench_${slug}.png`);
      this._showToast('Downloaded 1600×900 PNG Scorecard');
    });
    $('result-json').addEventListener('click', () => {
      const run = this._applyResultFormEdits();
      if (!run) return;
      this._downloadJson(run, `pulsebench_${run.id}.json`);
      this._showToast('Exported JSON. Import it on another device to compare');
    });
    $('result-compare').addEventListener('click', () => {
      const saved = this._savePendingRun(false);
      this._closeModals();
      if (saved) {
        this.compareFilterMode = getRunSuiteMode(saved);
      }
      this._openCompareModal();
    });
    $('result-watts').addEventListener('input', () => this._refreshResultEfficiencyPreview());

    document.querySelectorAll('[data-res-chart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.resultChartMode = btn.getAttribute('data-res-chart');
        document.querySelectorAll('[data-res-chart]').forEach((b) =>
          b.classList.toggle('active', b.getAttribute('data-res-chart') === this.resultChartMode)
        );
        this._syncResultChartHeading(this.pendingResultRun);
        if (this.pendingResultRun) this._drawResultChart(this.pendingResultRun);
      });
    });

    // Compare Modal mode filter tabs: [All | GPU | CPU | SoC]
    document.querySelectorAll('[data-cmp-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.compareFilterMode = btn.getAttribute('data-cmp-filter') || 'all';
        document.querySelectorAll('[data-cmp-filter]').forEach((b) =>
          b.classList.toggle('active', b.getAttribute('data-cmp-filter') === this.compareFilterMode)
        );
        this._populateCompareSelectors();
        this._renderCompareView();
        this._renderSavedList();
      });
    });

    // Custom A/B Run Picker triggers
    $('picker-btn-a').addEventListener('click', (e) => {
      e.stopPropagation();
      $('picker-menu-b').classList.remove('open');
      $('picker-btn-b').setAttribute('aria-expanded', 'false');
      const open = $('picker-menu-a').classList.toggle('open');
      $('picker-btn-a').setAttribute('aria-expanded', String(open));
    });
    $('picker-btn-b').addEventListener('click', (e) => {
      e.stopPropagation();
      $('picker-menu-a').classList.remove('open');
      $('picker-btn-a').setAttribute('aria-expanded', 'false');
      const open = $('picker-menu-b').classList.toggle('open');
      $('picker-btn-b').setAttribute('aria-expanded', String(open));
    });

    // Compare Modal actions
    $('compare-close').addEventListener('click', () => this._closeModals());
    $('btn-load-demo-ab').addEventListener('click', () => this._loadDemoRuns());
    $('btn-export-ab-png').addEventListener('click', async () => {
      const { runA, runB } = this._getSelectedCompareRuns();
      if (!runA || !runB) {
        this._showToast('Select two runs to export an A/B PNG Scorecard');
        return;
      }
      const url = await renderComparisonScorecardPng(runA, runB);
      triggerPngDownload(url, `pulsebench_ab_comparison_${Date.now()}.png`);
      this._showToast('Downloaded 1600×900 A/B Comparison PNG');
    });
    $('btn-import-json').addEventListener('click', () => $('import-json-input').click());
    $('import-json-input').addEventListener('change', (e) => this._handleJsonImport(e));

    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      let pressedOutside = false;
      bd.addEventListener('pointerdown', (e) => (pressedOutside = e.target === bd));
      bd.addEventListener('click', (e) => {
        // Selecting text can end outside the window. Only a press that also began there means "close".
        if (e.target === bd && pressedOutside) this._closeModals();
      });
    });
  }

  // ==========================================================================
  // UNIFIED SUITE MODE SWITCHING: GPU | CPU | SoC CONTENTION
  // ==========================================================================
  _setSuiteMode(modeId) {
    if (!['gpu', 'cpu', 'soc'].includes(modeId) || this.suiteMode === modeId) return;
    this.suiteMode = modeId;

    if (modeId === 'cpu') {
      this.scene.setRigType('cpu');
    } else {
      this.scene.setRigType('gpu');
      if (modeId === 'soc') {
        const socW = SOC_WORKLOADS[this.socWorkloadId] || SOC_WORKLOADS.emu_balanced;
        this.scene.setWorkload(socW.gpuWorkload);
      } else {
        this.scene.setWorkload(this.gpuWorkloadId);
      }
    }

    this._applySuiteModeUI();
    this._syncPopoverState();
    this._syncCameraPresetUI();
    this._updateHardwareStrip();
    this.scene.update(0.016, null);

    const msg =
      modeId === 'cpu'
        ? 'CPU test: WebAssembly math on every core'
        : modeId === 'soc'
          ? 'SoC test: CPU threads and 3D rendering at the same time'
          : 'GPU test: the same 3D scene on every device';
    this._showToast(msg);
  }

  _applySuiteModeUI() {
    document.querySelectorAll('[data-suite-mode]').forEach((btn) => {
      const active = btn.getAttribute('data-suite-mode') === this.suiteMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    $('brand-sub').textContent =
      this.suiteMode === 'cpu'
        ? 'WEBASSEMBLY CPU · 3D PAUSED'
        : this.suiteMode === 'soc'
          ? 'CPU + 3D GPU AT THE SAME TIME'
          : 'WEBGL 2 GPU · PBR + SSR + GTAO';

    // Update Camera Pill Labels to match active 3D Rig
    if (this.suiteMode === 'cpu') {
      $('cam-pill-c1').textContent = '1 · Cutaway';
      $('cam-pill-c2').textContent = '2 · Die';
      $('cam-pill-c3').textContent = '3 · Springs';
      $('cam-pill-c4').textContent = '4 · Fins';
      $('cam-pill-c5').textContent = '5 · Blueprint';
    } else {
      $('cam-pill-c1').textContent = '1 · Hero';
      $('cam-pill-c2').textContent = '2 · Plexi';
      $('cam-pill-c3').textContent = '3 · Die';
      $('cam-pill-c4').textContent = '4 · Fins';
      $('cam-pill-c5').textContent = '5 · Top';
    }

    // Rebuild 4-pill bottom workload rail for active mode
    const pills = SUITE_WORKLOAD_PILLS[this.suiteMode] || SUITE_WORKLOAD_PILLS.gpu;
    const activeW = this._getActiveWorkloadId();
    const box = $('workload-seg-box');
    box.innerHTML = pills
      .map(
        (p) => `
        <button class="pill ${p.id === activeW ? 'active' : ''}" type="button" role="tab" aria-selected="${p.id === activeW}" data-workload="${p.id}">
          <span class="lbl-full">${p.full}</span><span class="lbl-short">${p.short}</span>
        </button>`
      )
      .join('');

    box.querySelectorAll('[data-workload]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        const id = btn.getAttribute('data-workload');
        box.querySelectorAll('[data-workload]').forEach((b) => {
          const isAct = b.getAttribute('data-workload') === id;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', String(isAct));
        });
        if (this.suiteMode === 'cpu') {
          this.cpuWorkloadId = id;
          this.cpuEngine.resetIdleSnapshot();
          const info = CPU_WORKLOADS[id];
          if (info) this._showToast(`${info.name} — ${info.desc}`);
        } else if (this.suiteMode === 'soc') {
          this.socWorkloadId = id;
          const info = SOC_WORKLOADS[id];
          if (info) {
            this.scene.setWorkload(info.gpuWorkload);
            this._showToast(`${info.name} — ${info.desc}`);
          }
        } else {
          this.gpuWorkloadId = id;
          this.scene.setWorkload(id);
          const info = WORKLOADS[id];
          if (info) this._showToast(`${info.name} — ${info.desc}`);
        }
        this._syncPopoverState();
        this._updateHardwareStrip();
      });
    });

    this._resetRunButton();
  }

  _resetRunButton() {
    const name = { cpu: 'CPU', soc: 'SoC', gpu: 'GPU' }[this.suiteMode];
    const runBtn = $('btn-run');
    runBtn.classList.remove('btn-stop');
    runBtn.classList.add('btn-copper');
    runBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
      <span class="lbl-full">RUN ${name} BENCH</span><span class="lbl-short">RUN ${name}</span>
    `;
  }

  // ==========================================================================
  // 4-STEP INTERACTIVE UI SPOTLIGHT TOUR
  // ==========================================================================
  _startTour(stepIdx = 0) {
    if (this.brollMode) this._toggleBrollMode(false);
    this._closeModals();
    this.tourActive = true;
    $('tour-overlay').classList.add('open');
    $('btn-tour').classList.add('active');
    this._goToTourStep(stepIdx);
  }

  _closeTour(markSeen = true) {
    this.tourActive = false;
    $('tour-overlay').classList.remove('open');
    $('btn-tour').classList.remove('active');
    if (this.popoverOpen) this._setPopoverOpen(false);
    if (markSeen) this._markTourSeen();
  }

  _goToTourStep(idx) {
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, idx));
    this.tourStep = clamped;
    const step = TOUR_STEPS[clamped];

    this._setPopoverOpen(Boolean(step.openPopover));

    $('tour-step-tag').textContent = `STEP ${clamped + 1} OF ${TOUR_STEPS.length} · QUICK GUIDE`;
    $('tour-title').textContent = step.title;
    $('tour-body').innerHTML = step.body;
    $('tour-prev').style.display = clamped === 0 ? 'none' : 'inline-flex';
    const isLast = clamped === TOUR_STEPS.length - 1;
    if ($('tour-skip-bottom')) {
      $('tour-skip-bottom').style.display = isLast ? 'none' : 'inline-flex';
    }
    $('tour-next').textContent = isLast ? 'Got It ✓' : 'Next →';

    const dotsEl = $('tour-dots');
    dotsEl.innerHTML = TOUR_STEPS.map(
      (_, i) =>
        `<button class="tour-dot ${i === clamped ? 'active' : ''}" type="button" data-tour-dot="${i}" aria-label="Go to step ${i + 1}"></button>`
    ).join('');
    dotsEl.querySelectorAll('[data-tour-dot]').forEach((d) => {
      d.addEventListener('click', () => this._goToTourStep(Number(d.getAttribute('data-tour-dot'))));
    });

    requestAnimationFrame(() => this._positionTourSpotlight());
  }

  _positionTourSpotlight() {
    if (!this.tourActive || !this.shell) return;
    const step = TOUR_STEPS[this.tourStep];
    const shellRect = this.shell.getBoundingClientRect();
    const shellW = shellRect.width;
    const shellH = shellRect.height;
    if (shellW < 40 || shellH < 40) return;

    let targetEl = $(step.targetId);
    if (!targetEl || targetEl.getBoundingClientRect().width < 8) {
      targetEl = this.shell.querySelector('.bottom-dock') || this.shell;
    }

    const tRect = targetEl.getBoundingClientRect();
    const pad = 5;
    const rx = Math.max(4, Math.round(tRect.left - shellRect.left - pad));
    const ry = Math.max(4, Math.round(tRect.top - shellRect.top - pad));
    const rw = Math.max(24, Math.min(shellW - rx - 4, Math.round(tRect.width + pad * 2)));
    const rh = Math.max(24, Math.min(shellH - ry - 4, Math.round(tRect.height + pad * 2)));

    const ringEl = $('tour-ring');
    ringEl.style.left = `${rx}px`;
    ringEl.style.top = `${ry}px`;
    ringEl.style.width = `${rw}px`;
    ringEl.style.height = `${rh}px`;

    const cardEl = $('tour-card');
    const cRect = cardEl.getBoundingClientRect();
    const cw = Math.min(cRect.width || 348, shellW - 20);
    const ch = Math.min(cRect.height || 184, shellH - 20);

    const spaceAbove = ry - 10;
    const spaceBelow = shellH - (ry + rh) - 10;
    const spaceLeft = rx - 10;
    const spaceRight = shellW - (rx + rw) - 10;

    let cx = rx + rw / 2 - cw / 2;
    let cy = ry - ch - 12;

    if (spaceAbove >= ch + 12) {
      cy = ry - ch - 12;
    } else if (spaceBelow >= ch + 12) {
      cy = ry + rh + 12;
    } else if (spaceLeft >= cw + 12) {
      cx = rx - cw - 12;
      cy = ry + rh / 2 - ch / 2;
    } else if (spaceRight >= cw + 12) {
      cx = rx + rw + 12;
      cy = ry + rh / 2 - ch / 2;
    } else {
      cx = (shellW - cw) / 2;
      cy = spaceAbove >= spaceBelow ? 10 : Math.max(10, shellH - ch - 10);
    }

    cx = Math.max(10, Math.min(shellW - cw - 10, Math.round(cx)));
    cy = Math.max(10, Math.min(shellH - ch - 10, Math.round(cy)));
    cardEl.style.left = `${cx}px`;
    cardEl.style.top = `${cy}px`;
  }

  // ==========================================================================
  // CONFIGURATION POPOVER & CAMERA PRESETS
  // ==========================================================================
  _setPopoverOpen(open) {
    this.popoverOpen = open;
    if (open) $('toast').classList.remove('show');
    $('config-popover').classList.toggle('open', open);
    $('btn-config-popover').classList.toggle('active', open);
    $('btn-config-popover').setAttribute('aria-expanded', String(open));
  }

  _applyResolutionMode(modeId) {
    if (!RESOLUTION_MODES[modeId]) return;
    this.resMode = modeId;
    const res = this.scene.setResolutionMode(modeId);
    this._syncPopoverState();
    this._updateHardwareStrip();

    const m = RESOLUTION_MODES[modeId];
    if (res.clamped) {
      this._showToast(`${m.label} clamped to ${res.width}×${res.height} by GPU hardware texture limit`);
    } else if (m.locked) {
      this._confirmChoice(`Resolution fixed at ${m.fullLabel}`);
    } else {
      this._confirmChoice(`Native Viewport Resolution (${Math.round(this.resScale * 100)}% scale)`);
    }
  }

  _applyResolutionScalePct(pct) {
    const clamped = Math.max(50, Math.min(200, Math.round(pct)));
    this.resScale = clamped / 100;
    $('scale-slider').value = String(clamped);
    this.scene.setResolutionScale(this.resScale);
    this._syncPopoverState();
    this._updateHardwareStrip();
  }

  _selectCameraPreset(presetId, isReset = false) {
    if (this.scene.cinematicMode) {
      this.scene.setCinematicMode(false);
      $('broll-cam-toggle').classList.remove('active');
      $('broll-cam-toggle').textContent = '5-Shot Cut: OFF';
    }
    const shot = this.scene.setCameraPreset(presetId);
    this._syncCameraPresetUI();
    if (isReset) {
      this._confirmChoice('Reset to 45mm Hero Free Orbit');
    } else if (shot) {
      this._confirmChoice(`${shot.shortLabel} — ${shot.desc}`);
    } else {
      this._confirmChoice('Free Turntable Orbit — drag or pinch to inspect');
    }
  }

  _syncCameraPresetUI() {
    const activeId = this.scene.cameraPresetId || 'free';
    document.querySelectorAll('[data-cam-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-cam-preset') === activeId);
    });
    const shots = this.scene.getActiveCameraShots();
    const shot = shots.find((s) => s.id === activeId);
    const camSumEl = $('pop-cam-summary');
    if (camSumEl) {
      camSumEl.textContent = shot ? shot.shortLabel : 'Free Turntable Orbit';
    }
  }

  _syncPopoverState() {
    const isCpu = this.suiteMode === 'cpu';
    $('pop-sec-res').style.display = isCpu ? 'none' : 'flex';
    $('pop-sec-cpu').style.display = isCpu ? 'flex' : 'none';
    $('pop-sec-test').style.display = isCpu ? 'none' : 'flex';
    document.querySelectorAll('[data-test-mode]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-test-mode') === this.testMode)
    );
    $('pop-test-summary').textContent = TEST_MODE_UI[this.testMode].label;
    $('pop-test-desc').textContent = TEST_MODE_UI[this.testMode].desc;

    const tMeta = TIER_UI_META[this.tierId] || TIER_UI_META.heavy;
    document.querySelectorAll('[data-tier]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-tier') === this.tierId)
    );
    $('pop-tier-heading').textContent = isCpu ? '3D COPPER FIXTURE DETAIL' : 'GPU STRESS PRESET';
    $('pop-tier-summary').textContent = isCpu ? tMeta.cpuSummary : tMeta.summary;
    $('pop-tier-desc').textContent = isCpu
      ? 'Controls 3D LGA pogo-pin & skived copper micro-fin density during idle inspection (not drawn during Lab Lock runs).'
      : tMeta.desc;

    // CPU worker thread & viewport lock controls
    const resolvedThreads = this._getResolvedCpuThreads();
    $('pop-threads-summary').textContent =
      this.cpuThreadsSetting === 0
        ? `Auto (${this.cpuEngine.detectedCores} Threads)`
        : `${resolvedThreads} ${resolvedThreads === 1 ? 'Thread' : 'Threads'} Manual`;
    document.querySelectorAll('[data-cpu-threads]').forEach((b) =>
      b.classList.toggle('active', Number(b.getAttribute('data-cpu-threads')) === this.cpuThreadsSetting)
    );

    document.querySelectorAll('[data-cpu-view]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-cpu-view') === this.cpuViewportMode)
    );
    $('pop-cpu-view-summary').textContent =
      this.cpuViewportMode === 'lock0' ? 'Lab Lock (3D paused)' : 'Live 3D (15 FPS)';
    $('pop-cpu-view-desc').textContent =
      this.cpuViewportMode === 'lock0'
        ? 'Stops all WebGL drawing during CPU tests, so 3D work does not take power or heat headroom from the CPU.'
        : 'Keeps the 3D view moving at 15 FPS during CPU tests. This uses some power that the CPU could have had.';

    // GPU / SoC Resolution controls
    const rMode = RESOLUTION_MODES[this.resMode] || RESOLUTION_MODES['1080p'];
    const stats = this.scene.getRenderStats();
    const scalePct = Math.round(this.resScale * 100);

    document.querySelectorAll('[data-res-mode]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-res-mode') === this.resMode)
    );
    $('pop-res-summary').textContent = rMode.locked
      ? `${rMode.label} Locked · ${stats.width}×${stats.height}`
      : `Native ${scalePct}% · ${stats.width}×${stats.height}`;
    $('pop-res-desc').textContent = RES_UI_META[this.resMode] || RES_UI_META['1080p'];

    $('native-scale-wrap').style.display = !isCpu && this.resMode === 'native' ? 'flex' : 'none';
    $('pop-scale-summary').textContent = `${scalePct}% · ${stats.width}×${stats.height}`;
    document.querySelectorAll('[data-scale]').forEach((b) =>
      b.classList.toggle('active', Number(b.getAttribute('data-scale')) === scalePct)
    );

    // Duration selector
    const durContainer = $('seg-duration');
    const isSoak = this._isSoakWorkload();
    const durOptions = isSoak
      ? [
          { val: 180, short: '3m', full: '3m Thermal Soak' },
          { val: 300, short: '5m', full: '5m Thermal Soak' },
          { val: 600, short: '10m', full: '10m Thermal Soak' },
        ]
      : [
          { val: 15, short: '15s', full: '15s Quick Pass' },
          { val: 30, short: '30s', full: '30s Standard Pass' },
          { val: 60, short: '60s', full: '60s Extended Pass' },
        ];
    const activeDur = isSoak ? this.soakDurationSec : this.benchDurationSec;
    const matchedOpt = durOptions.find((o) => o.val === activeDur) || durOptions[1];
    $('pop-dur-summary').textContent = matchedOpt.full;

    durContainer.innerHTML = durOptions
      .map(
        (o) =>
          `<button class="seg-btn ${o.val === activeDur ? 'active' : ''}" type="button" data-dur="${o.val}">${o.short}</button>`
      )
      .join('');

    durContainer.querySelectorAll('[data-dur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this._isBenchmarkRunning()) return;
        const val = Number(btn.getAttribute('data-dur'));
        if (this._isSoakWorkload()) this.soakDurationSec = val;
        else this.benchDurationSec = val;
        this._syncPopoverState();
      });
    });

    const passes = this._getPasses();
    document.querySelectorAll('[data-passes]').forEach((b) => {
      b.classList.toggle('active', Number(b.getAttribute('data-passes')) === passes);
      b.disabled = isSoak && b.getAttribute('data-passes') !== '1';
    });
    const totalSec = passes * (this.cooldownSec + activeDur);
    $('pop-passes-summary').textContent = `About ${this._formatClock(totalSec)} total`;
    $('pop-passes-desc').textContent = isSoak
      ? `A soak is one long pass after a ${this.cooldownSec}s cooldown.`
      : passes === 1
        ? `One pass after a ${this.cooldownSec}s cooldown. Choose 3 or more to see how repeatable the result is.`
        : `Each pass starts after a ${this.cooldownSec}s cooldown. The middle result is reported, with the spread between passes.`;
    const lengthLabel = passes > 1 ? `${passes}×${matchedOpt.short}` : matchedOpt.short;

    if (isCpu) {
      const thPart = this.cpuWorkloadId === 'single' ? '1T' : `${resolvedThreads}T`;
      const lockPart = this.cpuViewportMode === 'lock0' ? 'Lab Lock' : '15FPS';
      $('config-trigger-label').textContent = `${thPart} · ${lockPart} · ${lengthLabel}`;
    } else if (this.suiteMode === 'soc') {
      const socInfo = SOC_WORKLOADS[this.socWorkloadId] || SOC_WORKLOADS.emu_balanced;
      const socT = socInfo.cpuThreads > 0 ? `${socInfo.cpuThreads}T` : `${this.cpuEngine.detectedCores}T`;
      const resTriggerPart = rMode.locked ? rMode.label : `Native`;
      $('config-trigger-label').textContent = `${socT}+${tMeta.short} · ${resTriggerPart} · ${lengthLabel}`;
    } else {
      const resTriggerPart = rMode.locked ? rMode.label : `Native ${scalePct}%`;
      $('config-trigger-label').textContent = `${tMeta.short} · ${resTriggerPart} · ${lengthLabel}`;
    }
    this._updateHud();
  }

  _formatClock(sec) {
    const whole = Math.max(0, Math.ceil(sec));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  }

  // ==========================================================================
  // FULLSCREEN & EXPANDED STAGE FALLBACK
  // ==========================================================================
  _syncFullscreenIcon() {
    const active = this._isNativeFullscreen() || this.stageMaximized;
    const enterIcon = $('icon-fullscreen-enter');
    const exitIcon = $('icon-fullscreen-exit');
    const btn = $('btn-fullscreen');
    if (enterIcon && exitIcon) {
      enterIcon.style.display = active ? 'none' : 'block';
      exitIcon.style.display = active ? 'block' : 'none';
    }
    if (btn) btn.classList.toggle('active', active);
  }

  _canUseNativeFullscreen() {
    const target = this.shell || document.documentElement;
    if (!(target.requestFullscreen || target.webkitRequestFullscreen)) return false;
    if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) return false;
    if (this._isEmbeddedIframe()) {
      try {
        const fe = window.frameElement;
        if (fe) {
          const allowAttr = fe.getAttribute('allow') || '';
          const hasAllowFs = fe.hasAttribute('allowfullscreen') || /\bfullscreen\b/i.test(allowAttr);
          if (!hasAllowFs) return false;
        }
      } catch {
        // Cross-origin iframe
      }
    }
    return true;
  }

  _activateExpandedStageFallback() {
    const vv = window.visualViewport;
    const winW = Math.round((vv && vv.width) || window.innerWidth || 960);
    const winH = Math.round((vv && vv.height) || window.innerHeight || 640);
    this._preMaximizedIframeH = this._lockedIframeH || this._getIframeFloorHeight(winW, winH);
    this._restoringUntilMs = 0;

    this.stageMaximized = true;
    this._iframeFixedHeight = false;
    const desiredH = this._getDesiredMaximizedHeight();
    this._handleViewportChange(true);
    this._showToastWithPopout(false);

    if (this._isEmbeddedIframe()) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!this.stageMaximized || this._isNativeFullscreen()) return;
          const curVv = window.visualViewport;
          const nowH = Math.round((curVv && curVv.height) || window.innerHeight || 640);
          if (nowH < desiredH - 36) {
            this._iframeFixedHeight = true;
            this._handleViewportChange(true);
            this._showToastWithPopout(true);
          }
        });
      });
    }
  }

  _toggleFullscreen() {
    if (this._isNativeFullscreen()) {
      try {
        if (document.exitFullscreen) {
          Promise.resolve(document.exitFullscreen())
            .catch(() => {})
            .finally(() => this._handleViewportChange(true));
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
          this._handleViewportChange(true);
        }
      } catch {
        this._handleViewportChange(true);
      }
      return;
    }

    if (this.stageMaximized) {
      this.stageMaximized = false;
      this._iframeFixedHeight = false;
      if (this._preMaximizedIframeH) {
        this._lockedIframeH = this._preMaximizedIframeH;
      }
      this._restoringUntilMs = performance.now() + 800;
      this._handleViewportChange(false);
      this._showToast('Restored standard viewport size');
      return;
    }

    if (this._canUseNativeFullscreen()) {
      const target = this.shell || document.documentElement;
      try {
        if (target.requestFullscreen) {
          const req = target.requestFullscreen();
          if (req && typeof req.then === 'function') {
            req
              .then(() => this._handleViewportChange(true))
              .catch(() => this._activateExpandedStageFallback());
            return;
          }
        } else if (target.webkitRequestFullscreen) {
          target.webkitRequestFullscreen();
          setTimeout(() => {
            if (this._isNativeFullscreen()) this._handleViewportChange(true);
            else this._activateExpandedStageFallback();
          }, 180);
          return;
        }
      } catch {
        // Fall through immediately to Expanded Stage fallback
      }
    }

    this._activateExpandedStageFallback();
  }

  _openStandaloneBlobTab() {
    try {
      const clone = document.documentElement.cloneNode(true);
      const cShell = clone.querySelector('#app-shell');
      if (cShell) {
        cShell.removeAttribute('style');
        cShell.classList.remove('short-landscape');
      }
      const cBody = clone.querySelector('body');
      if (cBody) cBody.className = '';
      const cToast = clone.querySelector('#toast');
      if (cToast) {
        cToast.className = 'toast';
        cToast.textContent = '';
      }
      clone.querySelectorAll('.open').forEach((n) => n.classList.remove('open'));
      const cFsBtn = clone.querySelector('#btn-fullscreen');
      if (cFsBtn) cFsBtn.classList.remove('active');
      const cTourBtn = clone.querySelector('#btn-tour');
      if (cTourBtn) cTourBtn.classList.remove('active');

      const htmlSrc = '<!DOCTYPE html>\n' + clone.outerHTML;
      const blob = new Blob([htmlSrc], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const win = window.open(url, '_blank');
      if (!win) {
        this._showToast('The browser blocked the new tab. Open PulseBench in its own tab for full screen');
      }
    } catch {
      this._showToast('Open PulseBench in its own browser tab for full screen');
    }
  }

  _showToastWithPopout(isFixedPane = false) {
    const el = $('toast');
    const msg = isFixedPane
      ? 'Preview pane blocks OS fullscreen'
      : 'Expanded Stage active (frame blocks OS fullscreen)';
    el.innerHTML = `${msg} <button id="btn-popout-tab" class="toast-action" type="button">Open Full Tab ↗</button>`;
    el.classList.add('show');
    const popBtn = $('btn-popout-tab');
    if (popBtn) {
      popBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._openStandaloneBlobTab();
      });
    }
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 8000);
  }

  _formatTris(tris) {
    if (!tris || tris <= 0) return '-- TRIS';
    if (tris >= 1000000) return `${(tris / 1000000).toFixed(2)}M TRIS`;
    return `${(tris / 1000).toFixed(0)}K TRIS`;
  }

  _updateHardwareStrip() {
    const stats = this.scene.getRenderStats();
    const displayGpu = this._getDisplayGpuName(stats.gpu);

    if (this.suiteMode === 'cpu') {
      const threads = this.cpuWorkloadId === 'single' ? 1 : this._getResolvedCpuThreads();
      $('hw-chip-k').textContent = 'CPU:';
      $('hw-gpu').textContent = `${this.cpuEngine.detectedCores} Logical Cores (${threads}T Active)`;
      $('hw-res').textContent =
        this.cpuViewportMode === 'lock0' ? 'Lab Lock' : 'Live 3D (15 FPS)';
    } else if (this.suiteMode === 'soc') {
      const socT = resolveSocThreads(this.socWorkloadId, this.cpuEngine.detectedCores);
      $('hw-chip-k').textContent = 'SoC:';
      $('hw-gpu').textContent = `${displayGpu} + ${socT}T WASM`;
      $('hw-res').textContent = stats.resLocked
        ? `${stats.resShortTag} · ${stats.width}×${stats.height}`
        : `Native · ${stats.width}×${stats.height}`;
    } else {
      $('hw-chip-k').textContent = 'GPU:';
      $('hw-gpu').textContent = displayGpu;
      $('hw-res').textContent = stats.resLocked
        ? `${stats.resShortTag} · ${stats.width}×${stats.height}`
        : `Native · ${stats.width}×${stats.height}`;
    }

    $('hw-gpu').title = stats.gpu.isMasked
      ? 'Browser privacy shield masks WebGL GPU model — you can tag your real SoC/GPU after a run'
      : stats.gpu.rawRenderer;
    if (stats.triangles > 0) $('hw-tris').textContent = this._formatTris(stats.triangles);
    $('hw-version').textContent = `v${BENCH_VERSION}`;
    $('download-copy').hidden = location.protocol === 'file:';
  }

  _updateSavedBadge() {
    $('compare-count').textContent = String(this.savedRuns.length);
  }

  _toggleBrollMode(enable) {
    this.brollMode = enable;
    if (enable) this._setPopoverOpen(false);
    document.body.classList.toggle('broll-mode', enable);
    if (enable) {
      const controls = $('broll-controls');
      controls.classList.add('awake');
      setTimeout(() => controls.classList.remove('awake'), 5000);
      this._showToast('Controls hidden. Use Show HUD at the top right, or press H, to bring them back', 5000);
    }
  }

  // ==========================================================================
  // RUNNING A BENCHMARK
  // ==========================================================================
  _initCpuOverlayThreadBars(count) {
    this._overlayThreadCount = count;
    const grid = $('cpu-thread-grid');
    const shown = Math.min(16, Math.max(1, count));
    const moreNote =
      count > 16
        ? `<div style="grid-column:1 / -1;font-family:var(--font-mono);font-size:8.5px;color:var(--text-muted);text-align:right">+${count - 16} more threads active</div>`
        : '';
    grid.innerHTML =
      Array.from(
        { length: shown },
        (_, i) => `
      <div class="cpu-thread-row">
        <span class="cpu-thread-id">T${i}</span>
        <div class="cpu-thread-track"><div id="cpu-tfill-${i}" class="cpu-thread-fill"></div></div>
      </div>`
      ).join('') + moreNote;
  }

  _getRunConfig() {
    return {
      suiteMode: this.suiteMode,
      testMode: this.testMode,
      gpuWorkloadId: this.gpuWorkloadId,
      cpuWorkloadId: this.cpuWorkloadId,
      socWorkloadId: this.socWorkloadId,
      tierId: this.tierId,
      resMode: this.resMode,
      resScale: this.resScale,
      durationSec: this._isSoakWorkload() ? this.soakDurationSec : this.benchDurationSec,
      passes: this._getPasses(),
      cooldownSec: this.cooldownSec,
      cpuThreads: this._getResolvedCpuThreads(),
      cpuViewportMode: this.cpuViewportMode,
      customGpuName: this.customChipNames.gpu,
      customCpuName: this.customChipNames.cpu,
    };
  }

  async _startBenchmark() {
    if (this.activeRun) return;
    if (this.scene.isContextLost()) {
      this._showToast('The graphics driver is still restarting. Try again in a moment');
      return;
    }
    this._setPopoverOpen(false);
    this._closeModals();
    if (this.tourActive) this._closeTour(true);
    // A button there would open a window on top of the running test.
    if ($('toast').querySelector('button')) $('toast').classList.remove('show');
    this._pausedOrbitHintShown = false;
    this._slowHintShown = false;

    const config = this._getRunConfig();
    const run = new BenchmarkRun({ scene: this.scene, cpuEngine: this.cpuEngine, telemetry: this.telemetry, config });
    this.activeRun = run;
    this._runStartMs = performance.now();
    this.telemetry.clearGraph();
    this.cpuEngine.resetIdleSnapshot();
    this._showRunUi(config);
    // Phones would otherwise dim or lock the screen in the middle of a long test.
    const wakeLock = navigator.wakeLock?.request('screen').catch(() => null);

    let result = null;
    try {
      result = await run.execute();
    } catch (err) {
      if (!(err instanceof RunStopped)) console.error(err);
      if (err.reason === 'context-lost') this._contextStopMs = performance.now();
      this._showToast(err instanceof RunStopped ? STOP_MESSAGES[err.reason] : `Benchmark error: ${err.message}`);
    } finally {
      this.activeRun = null;
      this._hideRunUi();
      wakeLock?.then((lock) => lock?.release());
    }
    if (result) {
      this.unsavedRuns = [result, ...this.unsavedRuns].slice(0, MAX_UNSAVED_RUNS);
      this.latestRun = result;
      this._openResultModal(result);
    }
  }

  _showRunUi(config) {
    document.body.classList.add('running-bench');
    const runBtn = $('btn-run');
    runBtn.classList.remove('btn-copper');
    runBtn.classList.add('btn-stop');
    runBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>
      <span>STOP</span>
    `;
    if (config.suiteMode === 'cpu' && config.cpuViewportMode === 'lock0') {
      this._initCpuOverlayThreadBars(config.cpuWorkloadId === 'single' ? 1 : config.cpuThreads);
      $('cpu-lab-overlay').classList.add('visible');
    }
    this._updateHud();
  }

  _hideRunUi() {
    $('cpu-lab-overlay').classList.remove('visible');
    document.body.classList.remove('running-bench');
    this._resetRunButton();
    $('run-progress-fill').style.width = '0%';
    this.lastInputMs = performance.now();
    this._syncShellSize(false);
    this._updateHardwareStrip();
    this._updateHud();
  }

  _dataUrlToBlobUrl(dataUrl) {
    try {
      const parts = dataUrl.split(',');
      if (parts.length < 2) return dataUrl;
      const mimeMatch = parts[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const bin = atob(parts[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    } catch {
      return dataUrl;
    }
  }

  _syncResultChartHeading(run) {
    if (!run) return;
    const mode = getRunSuiteMode(run);
    if (mode === 'cpu') {
      $('result-chart-title').textContent =
        this.resultChartMode === 'secondary'
          ? 'THROUGHPUT PER THREAD (GOPS)'
          : 'CPU THROUGHPUT OVER TIME (GOPS · HIGHER & FLATTER IS BETTER)';
      return;
    }
    const perPoint = (run.bucketsFps || []).length >= 2 && run.durationSec >= 30 ? 'EACH POINT IS ONE CAMERA LOOP' : 'OVER TIME';
    $('result-chart-title').textContent =
      this.resultChartMode === 'secondary'
        ? `FPS (${perPoint} · A FALLING LINE MEANS THROTTLING)`
        : this._frameChartTitle(run);
  }

  _frameChartTitle(run) {
    return run.testMode === 'uncapped' && Number.isFinite(run.gpuMs)
      ? 'GPU TIME PER FRAME (ms · LOWER & FLATTER IS BETTER)'
      : 'FRAME TIME (ms · LOWER & FLATTER IS BETTER)';
  }

  _rerunUncapped() {
    this._savePendingRun(false);
    this.testMode = 'uncapped';
    this._syncPopoverState();
    this._startBenchmark();
  }

  _openResultModal(run) {
    this.pendingResultRun = run;
    const mode = getRunSuiteMode(run);
    const resTag = formatRunResolutionTag(run, false).toUpperCase();

    $('result-modal-heading').textContent =
      mode === 'cpu'
        ? 'CPU BENCHMARK COMPLETE'
        : mode === 'soc'
          ? 'SoC BENCHMARK COMPLETE'
          : 'GPU BENCHMARK COMPLETE';
    $('result-subtitle').textContent =
      mode === 'cpu'
        ? `${(run.workloadName || 'CPU').toUpperCase()} · ${resTag} · ${run.durationSec}s`
        : `${TEST_MODE_UI[run.testMode].label.toUpperCase()} · ${(run.workloadName || 'Benchmark').toUpperCase()} · ${(run.tierLabel || 'Standard').toUpperCase()} · ${resTag} · ${run.durationSec}s`;
    $('result-conditions').textContent = describeConditions(run);
    const notices = getRunNotices(run);
    $('result-notices').innerHTML = notices.map((text) => `<div class="result-notice">${this._esc(text)}</div>`).join('');
    $('result-notices').style.display = notices.length > 0 ? 'flex' : 'none';

    const capped = mode !== 'cpu' && run.vsyncCapped;
    $('result-vsync-banner').style.display = capped ? 'flex' : 'none';
    if (capped) {
      $('result-vsync-title').textContent = `⚠ HELD BACK BY YOUR ~${run.vsyncHz} Hz DISPLAY`;
      $('result-vsync-desc').textContent = `For ${formatValue(run.cappedPct, 0, '%')} of the run the GPU was waiting for the screen, so this score shows the limit of the display, not of the GPU. Use the uncapped test to compare GPUs, and do not mix scores from the two tests.`;
    }

    $('result-hero-label').textContent =
      mode === 'cpu'
        ? run.workloadId === 'single' || run.sandboxSingleThread || (run.activeThreads || 1) <= 1
          ? 'SINGLE-CORE CPU SCORE'
          : 'MULTI-CORE CPU SCORE'
        : mode === 'soc'
          ? `COMBINED SoC SCORE (GPU ${(run.gpuScore || 0).toLocaleString()} · CPU ${(run.cpuScore || 0).toLocaleString()})`
          : 'GPU SCORE';
    $('result-score').textContent = (run.score || 0).toLocaleString();

    const thumbEl = $('result-thumb');
    if (this._thumbBlobUrl && this._thumbBlobUrl.startsWith('blob:')) {
      URL.revokeObjectURL(this._thumbBlobUrl);
      this._thumbBlobUrl = '';
    }
    if (run.thumbnail) {
      this._thumbBlobUrl = run.thumbnail.startsWith('data:')
        ? this._dataUrlToBlobUrl(run.thumbnail)
        : run.thumbnail;
      thumbEl.src = this._thumbBlobUrl;
      thumbEl.style.display = 'block';
    } else {
      thumbEl.removeAttribute('src');
      thumbEl.style.display = 'none';
    }

    const metrics = getRunMetrics(run);
    $('result-metrics').className = `result-metrics-strip count-${metrics.length}`;
    $('result-metrics').innerHTML = metrics
      .map((m) => `<div class="res-stat"><div class="stat-card-label">${m.label}</div><div class="stat-card-val">${formatMetric(m)}</div></div>`)
      .join('');
    $('res-tab-primary').textContent = mode === 'cpu' ? 'GOPS Over Time' : this._frameChartTitle(run).startsWith('GPU') ? 'GPU Time' : 'Frame Time';
    $('res-tab-secondary').textContent = mode === 'cpu' ? 'Per Thread' : 'FPS Over Time';

    this.resultChartMode = 'primary';
    document.querySelectorAll('[data-res-chart]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-res-chart') === 'primary')
    );
    this._syncResultChartHeading(run);

    $('result-label').value = run.label || `${run.gpu} · ${run.workloadName}`;
    $('result-gpu').value = run.gpu || '';
    const gpuLbl = $('result-gpu-label');
    if (mode === 'cpu') {
      gpuLbl.textContent = 'PROCESSOR / SoC CHIP (EDITABLE)';
      gpuLbl.classList.remove('warn-masked');
    } else if (this.scene.gpuInfo.isMasked && !this.customChipNames.gpu) {
      gpuLbl.textContent = 'GPU / SoC (MASKED BY SHIELD — EDIT)';
      gpuLbl.classList.add('warn-masked');
    } else {
      gpuLbl.textContent = 'GPU / SoC CHIP';
      gpuLbl.classList.remove('warn-masked');
    }

    $('result-watts').value = run.watts ? String(run.watts) : '';
    $('result-notes').value = run.notes || '';
    this._refreshResultEfficiencyPreview();

    this._openModal('result-modal');
    requestAnimationFrame(() => this._drawResultChart(run));
  }

  _drawResultChart(run) {
    const canvas = this.resultChartCanvas;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 480));
    const h = 126;
    canvas.width = w * dpr;
    canvas.height = h * dpr;

    const ctx = this.resultChartCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 44;
    const padR = 14;
    const padT = 12;
    const padB = 18;
    const gw = w - padL - padR;
    const gh = h - padT - padB;

    const mode = getRunSuiteMode(run);

    if (mode === 'cpu') {
      if (this.resultChartMode === 'secondary') {
        // Per-Thread WebAssembly Throughput Bar Chart (supports 1..64 threads cleanly with stepped axis labels!)
        const bars =
          run.perThreadGops && run.perThreadGops.length > 0 ? run.perThreadGops : [run.intGops || run.totalGops || 1];
        const maxG = Math.max(1, Math.max(...bars) * 1.18);
        ctx.fillStyle = '#8d96a5';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(`${maxG.toFixed(1)}G`, 2, padT + 6);
        ctx.fillText('0G', 14, padT + gh + 2);

        const slotW = gw / bars.length;
        const barW = Math.max(3, Math.min(44, slotW * 0.68));
        const labelStep = bars.length > 24 ? 4 : bars.length > 12 ? 2 : 1;
        bars.forEach((val, idx) => {
          const bh = Math.max(3, (val / maxG) * gh);
          const bx = padL + idx * slotW + (slotW - barW) / 2;
          const by = padT + gh - bh;

          const grad = ctx.createLinearGradient(0, by, 0, padT + gh);
          grad.addColorStop(0, '#f2b785');
          grad.addColorStop(1, '#c87d44');
          ctx.fillStyle = grad;
          ctx.fillRect(bx, by, barW, bh);

          if (idx % labelStep === 0 || idx === bars.length - 1) {
            ctx.fillStyle = '#8d96a5';
            ctx.font = '9.5px ui-monospace, monospace';
            ctx.fillText(`T${idx}`, bx + Math.max(-2, barW / 2 - 7), padT + gh + 13);
          }
        });
        return;
      }

      // Sustained CPU Throughput GOPS Timeline
      const raw = run.timelineGops || run.bucketsGops || [];
      const data = raw.length === 1 ? [raw[0], raw[0]] : raw;
      if (data.length < 2) return;

      const maxG = Math.max(2, Math.ceil(Math.max(...data) * 1.2));
      const yFor = (g) => padT + gh - (Math.min(g, maxG) / maxG) * gh;

      ctx.fillStyle = '#8d96a5';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${maxG}G`, 6, padT + 6);
      ctx.fillText(`${(maxG / 2).toFixed(1)}G`, 4, padT + gh / 2 + 4);
      ctx.fillText('0G', 14, padT + gh + 2);

      const peak = Math.max(...data);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(226, 155, 97, 0.35)';
      ctx.beginPath();
      ctx.moveTo(padL, yFor(peak));
      ctx.lineTo(padL + gw, yFor(peak));
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      data.forEach((v, i) => {
        const x = padL + (i / (data.length - 1)) * gw;
        const y = yFor(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#e29b61';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.lineTo(padL + gw, padT + gh);
      ctx.lineTo(padL, padT + gh);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + gh);
      grad.addColorStop(0, 'rgba(226, 155, 97, 0.25)');
      grad.addColorStop(1, 'rgba(226, 155, 97, 0.0)');
      ctx.fillStyle = grad;
      ctx.fill();
      return;
    }

    if (this.resultChartMode === 'secondary') {
      const rawData =
        run.bucketsFps && run.bucketsFps.length >= 2
          ? run.bucketsFps
          : (run.timelineMs || []).map((ms) => Number((1000 / Math.max(1, ms)).toFixed(1)));
      const data = rawData.length === 1 ? [rawData[0], rawData[0]] : rawData;
      if (data.length < 2) return;

      const maxFps = Math.max(10, Math.ceil((Math.max(...data) * 1.18) / 10) * 10);
      const yFor = (fps) => padT + gh - (Math.min(fps, maxFps) / maxFps) * gh;

      ctx.fillStyle = '#8d96a5';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${maxFps}fps`, 2, padT + 6);
      ctx.fillText(`${Math.round(maxFps / 2)}fps`, 2, padT + gh / 2 + 4);
      ctx.fillText('0fps', 8, padT + gh + 2);

      const peak = Math.max(...data);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(56, 211, 153, 0.35)';
      ctx.beginPath();
      ctx.moveTo(padL, yFor(peak));
      ctx.lineTo(padL + gw, yFor(peak));
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      data.forEach((v, i) => {
        const x = padL + (i / (data.length - 1)) * gw;
        const y = yFor(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#38d399';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.lineTo(padL + gw, padT + gh);
      ctx.lineTo(padL, padT + gh);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + gh);
      grad.addColorStop(0, 'rgba(56, 211, 153, 0.24)');
      grad.addColorStop(1, 'rgba(56, 211, 153, 0.0)');
      ctx.fillStyle = grad;
      ctx.fill();
    } else {
      const raw = run.timelineMs || [];
      const data = raw.length === 1 ? [raw[0], raw[0]] : raw;
      if (data.length < 2) return;

      let maxMs = 36;
      for (const v of data) if (v > maxMs) maxMs = v;
      maxMs = Math.min(2500, Math.ceil(maxMs / 4) * 4 + 4);
      const yFor = (ms) => padT + gh - (Math.min(ms, maxMs) / maxMs) * gh;

      ctx.fillStyle = '#8d96a5';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${maxMs}ms`, 2, padT + 6);
      ctx.fillText(`${Math.round(maxMs / 2)}ms`, 2, padT + gh / 2 + 4);
      ctx.fillText('0ms', 10, padT + gh + 2);

      ctx.save();
      ctx.setLineDash([4, 4]);
      [16.67, 33.33].forEach((ref) => {
        if (ref > maxMs) return;
        ctx.strokeStyle = ref < 20 ? 'rgba(226, 155, 97, 0.34)' : 'rgba(140, 154, 176, 0.24)';
        ctx.beginPath();
        ctx.moveTo(padL, yFor(ref));
        ctx.lineTo(padL + gw, yFor(ref));
        ctx.stroke();
      });
      ctx.restore();

      ctx.beginPath();
      data.forEach((v, i) => {
        const x = padL + (i / (data.length - 1)) * gw;
        const y = yFor(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#e29b61';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      ctx.lineTo(padL + gw, padT + gh);
      ctx.lineTo(padL, padT + gh);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + gh);
      grad.addColorStop(0, 'rgba(226, 155, 97, 0.24)');
      grad.addColorStop(1, 'rgba(226, 155, 97, 0.0)');
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }

  _refreshResultEfficiencyPreview() {
    const run = this.pendingResultRun;
    const el = $('result-eff-preview');
    if (!run) {
      el.textContent = '';
      return;
    }
    const mode = getRunSuiteMode(run);
    const w = parseFloat($('result-watts').value);
    if (w > 0 && isFinite(w)) {
      const primary =
        mode === 'cpu'
          ? `${((run.intGops || run.totalGops || 0) / w).toFixed(2)} GOPS/W`
          : `${((run.avgFps || 0) / w).toFixed(2)} FPS/W`;
      const ptsW = Math.round((run.score || 0) / w).toLocaleString();
      el.textContent = `${primary} · ${ptsW} PTS/W @ ${w.toFixed(1)}W`;
      el.style.color = '#38d399';
    } else {
      el.textContent =
        mode === 'cpu' ? 'Enter avg power (W) below for PTS/W & GOPS/W' : 'Enter avg power (W) below for FPS/W';
      el.style.color = '#8d96a5';
    }
  }

  _applyResultFormEdits() {
    if (!this.pendingResultRun) return null;
    const prevGpu = this.pendingResultRun.gpu || '';
    const gpuInput = $('result-gpu').value.trim();
    let labelInput = $('result-label').value.trim();
    const wattsVal = parseFloat($('result-watts').value);
    const notes = $('result-notes').value.trim();

    if (gpuInput) {
      if (gpuInput !== prevGpu) {
        if (prevGpu && labelInput.startsWith(`${prevGpu} · `)) {
          labelInput = `${gpuInput} · ${labelInput.slice(prevGpu.length + 3)}`;
          $('result-label').value = labelInput;
        }
        this._saveChipName(getRunSuiteMode(this.pendingResultRun) === 'cpu' ? 'cpu' : 'gpu', gpuInput);
        this._updateHardwareStrip();
      }
      this.pendingResultRun.gpu = gpuInput;
    }

    this.pendingResultRun.label = labelInput || this.pendingResultRun.label;
    this.pendingResultRun.watts = wattsVal > 0 && isFinite(wattsVal) ? Number(wattsVal.toFixed(2)) : null;
    this.pendingResultRun.notes = notes;
    return this.pendingResultRun;
  }

  _savePendingRun(closeAfter = true) {
    const run = this._applyResultFormEdits();
    if (!run) return null;
    const stored = this._changeRuns(
      (runs) => (runs.some((r) => r.id === run.id) ? runs.map((r) => (r.id === run.id ? run : r)) : [run, ...runs]),
      `Saved "${run.label}"`,
      { showDone: closeAfter }
    );
    this.unsavedRuns = this.unsavedRuns.filter((r) => r.id !== run.id);
    if (closeAfter && stored) this._closeModals();
    return run;
  }

  /**
   * Changes the library, starting from what is stored now, because another tab may have changed it too. Always tells the
   * user when something was not kept.
   */
  _changeRuns(change, doneMessage, { showDone = true, failMessage = 'Not saved: browser storage is full or blocked. Use Export JSON to keep this run' } = {}) {
    const current = this._storageFailed ? this.savedRuns : loadSavedRuns(this.savedRuns);
    this.savedRuns = change(current);
    const { ok, dropped } = saveRuns(this.savedRuns);
    this._storageFailed = !ok;
    if (dropped > 0) this.savedRuns.length -= dropped;
    this._updateSavedBadge();
    if (!ok) {
      this._showToast(failMessage, 6000);
    } else if (dropped > 0) {
      this._showToast(`${doneMessage}. The library is full, so the ${dropped} oldest ${dropped === 1 ? 'run was' : 'runs were'} removed`, 6000);
    } else if (showDone) {
      this._showToast(doneMessage);
    }
    return ok;
  }

  async _exportQuickPng() {
    const run = [this.latestRun, ...this.savedRuns].find((r) => r && !r.isSample && getRunSuiteMode(r) === this.suiteMode);
    if (!run) {
      const name = { cpu: 'a CPU', soc: 'an SoC', gpu: 'a GPU' }[this.suiteMode];
      this._showToast(`Run ${name} benchmark first, then export its scorecard`);
      return;
    }
    const url = await renderSingleScorecardPng(run, run.thumbnail ? '' : this.scene.captureSnapshot(720));
    triggerPngDownload(url, `pulsebench_scorecard_${Date.now()}.png`);
    this._showToast('Exported 1600×900 PNG Scorecard');
  }

  // ==========================================================================
  // A/B COMPARISON WINDOW
  // ==========================================================================
  _getFilteredSavedRuns() {
    if (this.compareFilterMode === 'all') return this.savedRuns;
    return this.savedRuns.filter((r) => getRunSuiteMode(r) === this.compareFilterMode);
  }

  _openCompareModal() {
    this._setPopoverOpen(false);
    document.querySelectorAll('[data-cmp-filter]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-cmp-filter') === this.compareFilterMode)
    );
    this._populateCompareSelectors();
    this._renderCompareView();
    this._renderSavedList();
    this._openModal('compare-modal');
  }

  _loadDemoRuns() {
    const targetMode = this.compareFilterMode !== 'all' ? this.compareFilterMode : this.suiteMode;
    const allSamples = createSampleComparisonRuns('all');
    const modePair = createSampleComparisonRuns(targetMode);

    const own = this.savedRuns.filter((r) => !r.isSample);
    if (own.length + allSamples.length > MAX_SAVED_RUNS) {
      this._showToast('The library is full. Remove a few runs to make room for the samples');
      return;
    }
    this._changeRuns(
      (runs) => [...runs.filter((r) => !r.isSample), ...allSamples],
      'Loaded sample runs. Their numbers are made up, to show how a comparison looks',
      { failMessage: 'Loaded sample runs until the next reload. Their numbers are made up, to show how a comparison looks' }
    );
    this._populateCompareSelectors(modePair[0].id, modePair[1].id);
    this._renderCompareView();
    this._renderSavedList();
  }

  _formatRunQuickSummary(r) {
    const mode = getRunSuiteMode(r);
    if (mode === 'cpu') {
      const eng = r.usedWasm === false ? 'JS32' : 'WASM';
      return `CPU · ${r.workloadName} · ${r.activeThreads || 1}T ${eng} · ${(r.score || 0).toLocaleString()} pts · ${(r.intGops || r.totalGops || 0).toFixed(2)} GOPS${r.watts ? ` · ${r.watts}W` : ''}`;
    }
    if (mode === 'soc') {
      return `SoC · ${r.workloadName} · ${formatRunResolutionTag(r, true)} · ${(r.score || 0).toLocaleString()} pts · ${r.avgFps} FPS + ${(r.intGops || r.totalGops || 0).toFixed(1)} GOPS${r.watts ? ` · ${r.watts}W` : ''}`;
    }
    return `GPU ${TEST_MODE_UI[r.testMode].label} · ${r.workloadName} · ${r.tierLabel} · ${formatRunResolutionTag(r, true)} · ${(r.score || 0).toLocaleString()} pts · ${r.avgFps} FPS${r.watts ? ` · ${r.watts}W` : ''}`;
  }

  _populateCompareSelectors(forceIdA = null, forceIdB = null) {
    const pool = this._getFilteredSavedRuns();
    if (pool.length === 0) {
      this.selectedCompareIdA = '';
      this.selectedCompareIdB = '';
      $('picker-label-a').textContent = 'No matching runs';
      $('picker-label-b').textContent = 'No matching runs';
      $('picker-menu-a').innerHTML = '';
      $('picker-menu-b').innerHTML = '';
      return;
    }

    if (forceIdA && pool.some((r) => r.id === forceIdA)) {
      this.selectedCompareIdA = forceIdA;
    } else if (!pool.some((r) => r.id === this.selectedCompareIdA)) {
      this.selectedCompareIdA = pool[Math.min(1, pool.length - 1)].id;
    }

    if (forceIdB && pool.some((r) => r.id === forceIdB)) {
      this.selectedCompareIdB = forceIdB;
    } else if (!pool.some((r) => r.id === this.selectedCompareIdB)) {
      const modeA = getRunSuiteMode(pool.find((r) => r.id === this.selectedCompareIdA) || pool[0]);
      const mate = pool.find((r) => r.id !== this.selectedCompareIdA && getRunSuiteMode(r) === modeA);
      this.selectedCompareIdB = mate ? mate.id : pool[0].id;
    }

    const buildMenu = (menuEl, btnEl, labelEl, selectedId, onPick) => {
      const selRun = pool.find((r) => r.id === selectedId);
      const selMode = getRunSuiteMode(selRun);
      const metricPart =
        selMode === 'cpu'
          ? `${(selRun?.intGops || selRun?.totalGops || 0).toFixed(2)} GOPS`
          : `${selRun?.avgFps || 0} FPS`;
      labelEl.textContent = selRun
        ? `[${selMode.toUpperCase()}] ${selRun.label} (${(selRun.score || 0).toLocaleString()} pts · ${metricPart})`
        : 'Select run…';

      menuEl.innerHTML = pool
        .map(
          (r) => `
          <button class="picker-opt ${r.id === selectedId ? 'selected' : ''}" type="button" role="option" aria-selected="${r.id === selectedId}" data-pick-id="${this._esc(r.id)}">
            <span>[${getRunSuiteMode(r).toUpperCase()}] ${this._esc(r.label)}</span>
            <small>${this._esc(this._formatRunQuickSummary(r))} · ${this._esc(describeConditions(r))}</small>
          </button>
        `
        )
        .join('');

      menuEl.querySelectorAll('[data-pick-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          menuEl.classList.remove('open');
          btnEl.setAttribute('aria-expanded', 'false');
          onPick(btn.getAttribute('data-pick-id'));
        });
      });
    };

    buildMenu($('picker-menu-a'), $('picker-btn-a'), $('picker-label-a'), this.selectedCompareIdA, (id) => {
      this.selectedCompareIdA = id;
      this._populateCompareSelectors();
      this._renderCompareView();
    });

    buildMenu($('picker-menu-b'), $('picker-btn-b'), $('picker-label-b'), this.selectedCompareIdB, (id) => {
      this.selectedCompareIdB = id;
      this._populateCompareSelectors();
      this._renderCompareView();
    });
  }

  _getSelectedCompareRuns() {
    const pool = this._getFilteredSavedRuns();
    return {
      runA: pool.find((r) => r.id === this.selectedCompareIdA) || null,
      runB: pool.find((r) => r.id === this.selectedCompareIdB) || null,
    };
  }

  _renderCompareView() {
    const { runA, runB } = this._getSelectedCompareRuns();
    const emptyEl = $('compare-empty');
    const contentEl = $('compare-content');

    if (!runA || !runB) {
      emptyEl.style.display = 'flex';
      contentEl.style.display = 'none';
      return;
    }

    emptyEl.style.display = 'none';
    contentEl.style.display = 'flex';

    const parity = checkCompareParity(runA, runB);
    const clean = parity.matched && parity.cautions.length === 0;
    const advice = clean
      ? 'Same work, same conditions'
      : parity.matched
        ? 'Same work, but these differences can explain a gap on their own'
        : 'Not a fair comparison. Use the same settings for both runs';
    $('compare-parity-banner').className = `parity-banner ${clean ? 'matched' : 'differ'}`;
    $('compare-parity-banner').innerHTML = `<strong>${clean ? '✓' : '⚠'} ${parity.badgeText}</strong> <span>${this._esc(parity.detailText)} · ${advice}</span>`;

    const mode = getRunSuiteMode(runA);
    const modeB = getRunSuiteMode(runB);
    if (mode !== modeB) {
      $('delta-strip').innerHTML = `
        <div class="delta-card" style="grid-column:1 / -1">
          <div class="stat-card-label">INCOMPATIBLE SUITE MODES (${mode.toUpperCase()} vs ${modeB.toUpperCase()})</div>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:4px">
            Select two runs from the same suite mode (GPU vs GPU, CPU vs CPU, or SoC vs SoC) to compute meaningful A/B deltas.
          </div>
        </div>
      `;
      $('compare-bars').innerHTML = `<div style="font-size:12px;color:var(--text-muted)">Use the GPU / CPU / SoC filter tabs above to pair matching runs.</div>`;
      $('compare-chart-heading').textContent = 'CROSS-MODE SELECTION — TIMELINE UNITS DIFFER (ms vs GOPS)';
      const ctx = this.compareCtx;
      ctx.clearRect(0, 0, this.compareCanvas.width, this.compareCanvas.height);
      return;
    }

    $('compare-chart-heading').textContent =
      mode === 'cpu' ? 'CPU THROUGHPUT OVER TIME (GOPS · HIGHER & FLATTER IS BETTER)' : this._frameChartTitle(runA);

    const rows = getCompareRows(runA, runB);
    const verdicts = {
      noise: { cls: 'neutral', text: (m) => `within noise (±${m}%)` },
      better: { cls: 'pos', text: (m) => `better · noise ±${m}%` },
      worse: { cls: 'neg', text: (m) => `worse · noise ±${m}%` },
    };
    const judgedRows = rows.filter((row) => row.judged);
    // More than six tiles go in two even rows.
    $('delta-strip').style.setProperty('--delta-columns', judgedRows.length > 6 ? Math.ceil(judgedRows.length / 2) : judgedRows.length);
    $('delta-strip').innerHTML = judgedRows
      .map(({ label, judged }) => {
        const { cls, text } = verdicts[judged.verdict];
        return `
          <div class="delta-card">
            <div class="stat-card-label">${label}</div>
            <div class="delta-val ${cls}">${judged.deltaPct > 0 ? '+' : ''}${judged.deltaPct.toFixed(1)}%</div>
            <div class="delta-note">${text(judged.marginPct)}</div>
          </div>
        `;
      })
      .join('');

    $('compare-bars').innerHTML = rows
      .map((row) => {
        const max = Math.max(row.a || 0, row.b || 0, 0.001);
        const width = (v) => (Number.isFinite(v) ? Math.max(1, (v / max) * 100).toFixed(1) : 0);
        const text = (value) => formatMetric({ ...row, value });
        return `
          <div class="bar-row">
            <div class="bar-row-head">
              <span>${row.label}</span>
              <span><strong style="color:#e29b61">A: ${text(row.a)}</strong> · <strong style="color:#58c4dd">B: ${text(row.b)}</strong></span>
            </div>
            <div class="bar-track"><div class="bar-fill-a" style="width:${width(row.a)}%"></div></div>
            <div class="bar-track"><div class="bar-fill-b" style="width:${width(row.b)}%"></div></div>
          </div>
        `;
      })
      .join('');

    requestAnimationFrame(() => this._drawCompareChart(runA, runB));
  }

  _drawCompareChart(runA, runB) {
    const canvas = this.compareCanvas;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 420));
    const h = 190;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = this.compareCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (getRunSuiteMode(runA) !== getRunSuiteMode(runB)) return;

    const padL = 42;
    const padR = 12;
    const padT = 14;
    const padB = 18;
    const gw = w - padL - padR;
    const gh = h - padT - padB;

    const mode = getRunSuiteMode(runA);

    if (mode === 'cpu') {
      const sA = runA.timelineGops || runA.bucketsGops || [];
      const sB = runB.timelineGops || runB.bucketsGops || [];
      let maxG = 4;
      for (const v of [...sA, ...sB]) if (v > maxG) maxG = v;
      maxG = Math.ceil(maxG * 1.18);
      const yFor = (v) => padT + gh - (Math.min(v, maxG) / maxG) * gh;

      ctx.fillStyle = '#6f7c91';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${maxG}G`, 4, padT + 6);
      ctx.fillText(`${(maxG / 2).toFixed(1)}G`, 2, padT + gh / 2 + 4);
      ctx.fillText('0G', 10, padT + gh + 2);

      const drawGops = (arr, stroke) => {
        if (!arr || arr.length === 0) return;
        const pts = arr.length === 1 ? [arr[0], arr[0]] : arr;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const x = padL + (i / (pts.length - 1)) * gw;
          const y = yFor(pts[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      };
      drawGops(sA, '#e29b61');
      drawGops(sB, '#58c4dd');
      return;
    }

    let maxMs = 36;
    for (const v of [...(runA.timelineMs || []), ...(runB.timelineMs || [])]) {
      if (v > maxMs) maxMs = v;
    }
    maxMs = Math.min(2500, Math.ceil(maxMs / 4) * 4 + 4);
    const yFor = (ms) => padT + gh - (Math.min(ms, maxMs) / maxMs) * gh;

    ctx.save();
    ctx.setLineDash([4, 4]);
    [
      { ms: 16.67, col: 'rgba(226, 155, 97, 0.34)' },
      { ms: 33.33, col: 'rgba(140, 154, 176, 0.24)' },
    ].forEach((ref) => {
      if (ref.ms > maxMs) return;
      const ry = yFor(ref.ms);
      ctx.strokeStyle = ref.col;
      ctx.beginPath();
      ctx.moveTo(padL, ry);
      ctx.lineTo(padL + gw, ry);
      ctx.stroke();
    });
    ctx.restore();

    ctx.fillStyle = '#6f7c91';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`${maxMs}ms`, 2, padT + 6);
    ctx.fillText(`${Math.round(maxMs / 2)}ms`, 2, padT + gh / 2 + 4);
    ctx.fillText('0ms', 10, padT + gh + 2);

    const drawSeries = (arr, stroke) => {
      if (!arr || arr.length === 0) return;
      const pts = arr.length === 1 ? [arr[0], arr[0]] : arr;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = padL + (i / (pts.length - 1)) * gw;
        const y = yFor(pts[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.1;
      ctx.stroke();
    };

    drawSeries(runA.timelineMs, '#e29b61');
    drawSeries(runB.timelineMs, '#58c4dd');
  }

  _renderSavedList() {
    const listEl = $('saved-runs-list');
    const pool = this._getFilteredSavedRuns();
    const unsavedRows = this.unsavedRuns
      .map(
        (r) => `
      <div class="saved-item">
        <span class="saved-item-meta">Not saved: ${this._esc(r.label)} · ${(r.score || 0).toLocaleString()} pts</span>
        <button class="btn" style="height:28px;padding:0 9px;font-size:11px;flex-shrink:0" type="button" data-open-unsaved="${this._esc(r.id)}">Open</button>
      </div>
    `
      )
      .join('');
    const emptyRow = pool.length === 0 ? `<div class="saved-item"><span class="saved-item-meta">No runs saved in this category yet.</span></div>` : '';

    listEl.innerHTML = unsavedRows + emptyRow + pool
      .map(
        (r) => `
      <div class="saved-item">
        <div style="min-width:0">
          <div style="font-weight:600;color:#f4f6fa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">[${getRunSuiteMode(r).toUpperCase()}] ${this._esc(r.label)}</div>
          <div class="saved-item-meta">${this._esc(this._formatRunQuickSummary(r))} · ${this._esc(describeConditions(r))}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button class="btn" style="height:28px;padding:0 9px;font-size:11px" type="button" data-export-run="${this._esc(r.id)}">JSON</button>
          <button class="btn" style="height:28px;padding:0 9px;font-size:11px;color:#ef8e8c" type="button" data-del-run="${this._esc(r.id)}">Remove</button>
        </div>
      </div>
    `
      )
      .join('');

    listEl.querySelectorAll('[data-open-unsaved]').forEach((b) => {
      b.addEventListener('click', () => {
        const run = this.unsavedRuns.find((r) => r.id === b.getAttribute('data-open-unsaved'));
        this._closeModals();
        this._openResultModal(run);
      });
    });
    listEl.querySelectorAll('[data-export-run]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.getAttribute('data-export-run');
        const run = this.savedRuns.find((r) => r.id === id);
        if (run) this._downloadJson(run, `pulsebench_${run.id}.json`);
      });
    });

    listEl.querySelectorAll('[data-del-run]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.getAttribute('data-del-run');
        this._changeRuns((runs) => runs.filter((r) => r.id !== id), 'Run removed', {
          failMessage: 'Removed for now. Browser storage is blocked, so this run may be back after a reload',
        });
        this._populateCompareSelectors();
        this._renderCompareView();
        this._renderSavedList();
      });
    });
  }

  _handleJsonImport(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const items = Array.isArray(parsed) ? parsed : [parsed];
        let merged;
        this._changeRuns((runs) => (merged = mergeImportedRuns(runs, items)).runs, '', {
          showDone: false,
          failMessage: 'Imported for now. Browser storage is full or blocked, so these runs will be gone after a reload',
        });
        const { added, skipped } = merged;
        this._populateCompareSelectors();
        this._renderCompareView();
        this._renderSavedList();
        if (this._storageFailed) return;
        if (skipped > 0) {
          this._showToast(`Imported ${added} of ${added + skipped} runs. The library holds ${MAX_SAVED_RUNS}, so remove some to make room for the rest`, 7000);
        } else if (added > 0) {
          this._showToast(`Imported ${added} run${added > 1 ? 's' : ''}`);
        } else {
          this._showToast('No new valid PulseBench runs found in JSON');
        }
      } catch {
        this._showToast('Could not parse JSON file');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file);
  }

  _downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Moves keyboard focus into the window. Everything behind it cannot be reached until it closes. */
  _openModal(id) {
    const modal = $(id);
    if (!document.querySelector('.modal-backdrop.open')) this._focusBeforeModal = document.activeElement;
    modal.classList.add('open');
    for (const el of modal.parentElement.children) el.inert = el !== modal && el.id !== 'toast';
    modal.querySelector('.modal').focus({ preventScroll: true });
  }

  _closeModals() {
    const open = document.querySelector('.modal-backdrop.open');
    if (!open) return;
    const wasResult = open.id === 'result-modal';
    if (wasResult) this._applyResultFormEdits();
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.remove('open'));
    for (const el of open.parentElement.children) el.inert = false;
    this._focusBeforeModal?.focus?.({ preventScroll: true });
    const run = this.pendingResultRun;
    if (wasResult && this.unsavedRuns.includes(run)) {
      this._showToast('Not saved. Stays under Compare until you close this page', 10000, { label: 'Reopen', onClick: () => this._openResultModal(run) });
    }
  }

  /** For choices the open settings menu already shows, where a pop-up would only cover its text. */
  _confirmChoice(msg) {
    if (!this.popoverOpen) this._showToast(msg);
  }

  _showToast(msg, durationMs = Math.max(2900, msg.length * 55), action = null) {
    const el = $('toast');
    el.textContent = msg;
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'toast-action';
      button.textContent = action.label;
      button.addEventListener('click', () => {
        if (!el.classList.contains('show')) return; // it is fading out
        el.classList.remove('show');
        action.onClick();
      });
      el.append(button);
    }
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), durationMs);
  }

  _esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ==========================================================================
  // LIVE OSCILLOSCOPE (FRAME-TIME ms IN GPU/SoC MODE · GOPS IN CPU MODE)
  // ==========================================================================
  _drawOscilloscope(ringData, isCpuGops = false) {
    const canvas = this.oscCanvas;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    const ctx = this.oscCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (isCpuGops) {
      let maxG = 4;
      for (let i = 0; i < ringData.length; i++) {
        if (ringData[i] > maxG) maxG = ringData[i];
      }
      maxG = Math.ceil(maxG * 1.22);
      const yFor = (v) => h - 3 - (Math.min(v, maxG) / maxG) * (h - 15);
      const yMid = yFor(maxG * 0.5);
      const plotW = w - 48;

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 155, 97, 0.22)';
      ctx.beginPath();
      ctx.moveTo(0, yMid);
      ctx.lineTo(plotW, yMid);
      ctx.stroke();
      ctx.restore();

      const len = ringData.length;
      if (len < 1) {
        ctx.fillStyle = '#7c879b';
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.fillText('0.0G', plotW + 6, Math.max(11, yMid + 3));
        return;
      }

      const pts = len === 1 ? [ringData[0], ringData[0]] : ringData;
      const latestG = pts[pts.length - 1] || 0;
      const tipY = yFor(latestG);

      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = (i / (pts.length - 1)) * plotW;
        const y = yFor(pts[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#e29b61';
      ctx.lineWidth = 1.85;
      ctx.stroke();

      ctx.lineTo(plotW, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(226, 155, 97, 0.24)');
      grad.addColorStop(1, 'rgba(226, 155, 97, 0.0)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Glowing live tip dot + exact latest GOPS value on right axis so it always agrees with INT64 ALU readout!
      ctx.fillStyle = '#f5be8e';
      ctx.beginPath();
      ctx.arc(plotW, tipY, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 9.5px ui-monospace, monospace';
      ctx.fillText(`${latestG.toFixed(1)}G`, plotW + 6, Math.max(10, Math.min(h - 3, tipY + 3)));
      return;
    }

    let maxMs = 36;
    for (let i = 0; i < ringData.length; i++) {
      if (ringData[i] > maxMs) maxMs = ringData[i];
    }
    maxMs = Math.min(96, Math.ceil(maxMs / 4) * 4);
    const yFor = (ms) => h - 3 - (Math.min(ms, maxMs) / maxMs) * (h - 15);

    const y60 = yFor(16.67);
    const y30 = yFor(33.33);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(226, 155, 97, 0.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y60);
    ctx.lineTo(w - 46, y60);
    ctx.stroke();

    if (maxMs >= 36) {
      ctx.strokeStyle = 'rgba(140, 154, 176, 0.2)';
      ctx.beginPath();
      ctx.moveTo(0, y30);
      ctx.lineTo(w - 46, y30);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = '#cf8c55';
    ctx.font = '600 9px ui-monospace, monospace';
    ctx.fillText('16.7ms', w - 42, Math.max(10, y60 + 3));

    const len = ringData.length;
    if (len < 2) return;

    const plotW = w - 48;
    ctx.beginPath();
    for (let i = 0; i < len; i++) {
      const x = (i / (len - 1)) * plotW;
      const y = yFor(ringData[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#e29b61';
    ctx.lineWidth = 1.7;
    ctx.stroke();

    ctx.lineTo(plotW, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(226, 155, 97, 0.22)');
    grad.addColorStop(1, 'rgba(226, 155, 97, 0.0)');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.fillStyle = '#ef5350';
    for (let i = 1; i < len; i++) {
      if (ringData[i] > 28 && ringData[i] > ringData[i - 1] * 1.45) {
        const x = (i / (len - 1)) * plotW;
        const y = yFor(ringData[i]);
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** All live numbers in one place. Label and value come from the same entry, so they cannot disagree. */
  _getHudView(state) {
    const orDash = (value, digits, unit) => (Number.isFinite(value) && value > 0 ? formatValue(value, digits, unit) : '--');
    const soak = this._isSoakWorkload();
    const cpu = state?.cpu?.live;
    const cpuInt = [cpu?.usedWasm === false ? 'CPU INT32' : 'CPU INT64', orDash(cpu?.intGops, 1, 'GOPS')];

    if (this.suiteMode === 'cpu') {
      const threads = this.cpuWorkloadId === 'single' ? 1 : this._getResolvedCpuThreads();
      const ready = !(cpu?.intGops > 0);
      return {
        hero: ready ? 'READY' : cpu.score.toLocaleString(),
        heroUnit: ready ? '' : 'PTS',
        tiles: [
          cpuInt,
          ['FP64', orDash(cpu?.fpGflops, 1, 'GFLOPS')],
          ['4MB LATENCY', orDash(cpu?.cacheLatencyNs, 1, 'ns')],
          soak ? ['STABILITY', orDash(cpu?.stabilityPct, 1, '%')] : ['THREADS', `${ready ? threads : cpu.activeThreads}T`],
        ],
        graphTag: 'CPU THROUGHPUT (GOPS)',
        pill: ready ? '' : `${cpuInt[1]} · ${orDash(cpu.cacheLatencyNs, 0, 'ns')}`,
      };
    }

    const gpu = state?.gpu;
    const uncapped = this.testMode === 'uncapped';
    const frame = ['FRAME', orDash(gpu?.avgMs, 1, 'ms')];
    const first = uncapped ? ['GPU TIME', this.hasGpuTimer ? orDash(gpu?.gpuMs, 1, 'ms') : 'n/a'] : ['1% LOW', orDash(gpu?.onePctLow, 1)];
    const isSoc = this.suiteMode === 'soc';
    const second = isSoc ? cpuInt : uncapped ? frame : ['0.1% LOW', orDash(gpu?.pointOnePctLow, 1)];
    const third = uncapped && !isSoc ? ['PASS', state ? `${state.pass}/${state.passes}` : `${this._getPasses()}×`] : frame;
    const last = soak ? ['STABILITY', orDash(gpu?.stabilityPct, 1, '%')] : [isSoc ? 'GPU SCORE' : 'SCORE', orDash(gpu?.score, 0)];
    return {
      hero: gpu?.avgFps > 0 ? gpu.avgFps.toFixed(1) : 'READY',
      heroUnit: gpu?.avgFps > 0 ? 'FPS' : '',
      tiles: [first, second, third, last],
      graphTag: uncapped && this.hasGpuTimer ? 'GPU TIME PER FRAME (ms)' : gpu && !uncapped ? `FRAME TIME · JITTER ${gpu.jitterMs.toFixed(2)}ms` : 'FRAME TIME (ms)',
      pill: gpu?.avgFps > 0 ? `${frame[1]} · ${first[0]} ${first[1]}` : '',
    };
  }

  _describePhase(state) {
    const pass = state.passes > 1 ? `PASS ${state.pass}/${state.passes} · ` : '';
    if (state.phase === 'cooldown') return `${pass}COOLING DOWN`;
    if (state.phase === 'warmup') return `${pass}WARMING UP`;
    return pass + (this.suiteMode === 'cpu' ? state.cpu.live.phaseLabel : this.scene.getBenchmarkActLabel(state.elapsedSec));
  }

  _updateHud() {
    const state = this.activeRun?.state;
    const view = this._getHudView(state);
    $('val-fps').textContent = view.hero;
    $('val-hero-unit').textContent = view.heroUnit;
    [['tile-1-label', 'val-1pct'], ['tile-2-label', 'val-01pct'], ['tile-3-label', 'val-frame-ms'], ['tile-5-label', 'val-score']].forEach(
      ([labelId, valueId], i) => {
        $(labelId).textContent = view.tiles[i][0];
        $(valueId).textContent = view.tiles[i][1];
      }
    );
    $('osc-live-tag').textContent = view.graphTag;
    $('broll-fps-val').textContent = `${view.hero} ${view.heroUnit}`.trim();
    $('broll-ms-val').textContent = view.pill;
    $('hw-tris').textContent = this._formatTris(this.scene.getRenderStats().triangles);

    if (state) {
      const pct = Math.round(state.progress * 100);
      $('run-progress-fill').style.width = `${pct}%`;
      $('run-act-label').textContent = this._describePhase(state);
      $('run-timer-label').textContent = `${this._formatClock(state.remainingSec)} LEFT · ${pct}%`;
      if (this.suiteMode === 'cpu' && this.cpuViewportMode === 'lock0') this._updateCpuOverlay(state);
      const expectedFps = state.expectedFps || (state.elapsedSec >= 1 && state.gpu?.avgFps) || 0;
      if (!this._slowHintShown && this.suiteMode !== 'cpu' && isPresetTooHeavy({ avgFps: expectedFps, tierId: this.tierId })) {
        this._slowHintShown = true;
        this._showToast(
          `Only about ${Math.max(1, Math.round(expectedFps))} FPS here, so this will take about ${this._formatClock(state.remainingSec)} more. For a quicker test, stop and choose a lighter preset`,
          9000
        );
      }
    }
    if (!this.brollMode) {
      const isCpu = this.suiteMode === 'cpu';
      this._drawOscilloscope(isCpu ? this.cpuEngine.getTimelineOrdered() : this.telemetry.getRingOrdered(), isCpu);
    }
  }

  _updateCpuOverlay(state) {
    const live = state.cpu?.live || this.cpuEngine.lastLiveSnapshot;
    $('cpu-lab-phase').textContent = state.phase === 'measure' ? live.shortOverlayLabel : this._describePhase(state);
    $('cpu-lab-int').textContent = formatValue(live.intGops, 1, 'GOPS');
    $('cpu-lab-fp').textContent = formatValue(live.fpGflops, 1, 'GFLOPS');
    $('cpu-lab-lat').textContent = formatValue(live.cacheLatencyNs, 1, 'ns');
    const threads = this.activeRun.cpuThreads;
    if (threads > 0 && threads !== this._overlayThreadCount) this._initCpuOverlayThreadBars(threads);
    const loads = state.phase === 'measure' ? state.cpu.threadLoads : [];
    const max = Math.max(1.2, ...loads);
    for (let i = 0; i < Math.min(16, this._overlayThreadCount); i++) {
      $(`cpu-tfill-${i}`).style.width = `${Math.round(((loads[i] || 0) / max) * 100)}%`;
    }
  }

  /** Triangle count, plus a live FPS pill for people recording the preview with the HUD hidden. */
  _updateIdleReadouts(nowMs, deltaMs) {
    this._idleFrameMs = this._idleFrameMs ? this._idleFrameMs * 0.95 + deltaMs * 0.05 : deltaMs;
    if (nowMs - (this._idleReadoutMs || 0) < 250) return;
    this._idleReadoutMs = nowMs;
    $('hw-tris').textContent = this._formatTris(this.scene.getRenderStats().triangles);
    if (this.brollMode) {
      $('broll-fps-val').textContent = `${(1000 / this._idleFrameMs).toFixed(1)} FPS`;
      $('broll-ms-val').textContent = `${this._idleFrameMs.toFixed(1)} ms`;
    }
  }

  /** Draws the idle preview. During a run it only refreshes the numbers; BenchmarkRun does the drawing. */
  _startLoop() {
    let lastRenderMs = performance.now();
    const tick = (nowMs) => {
      const isRunning = Boolean(this.activeRun);
      if (document.hidden && !isRunning) {
        setTimeout(() => requestAnimationFrame(tick), 450);
        return;
      }

      const intervalMs = isRunning
        ? Infinity
        : idleFrameIntervalMs({
            modalOpen: Boolean(document.querySelector('.modal-backdrop.open')),
            recording: this.brollMode,
            interacting: this.scene.pointer.pointers.size > 0,
            msSinceInput: nowMs - this.lastInputMs,
          });
      // A resized canvas is blank until redrawn, so that needs one frame even while the preview is paused.
      const mustRedraw = this.scene._needsResizeRedraw && !(isRunning && this.suiteMode !== 'cpu');
      if ((nowMs - lastRenderMs >= intervalMs - 2 || mustRedraw) && !this.scene.isContextLost()) {
        this.scene._needsResizeRedraw = false;
        const deltaMs = nowMs - lastRenderMs;
        this.scene.update(deltaMs / 1000);
        lastRenderMs = nowMs;
        if (!isRunning) this._updateIdleReadouts(nowMs, deltaMs);
      }
      if (isRunning) this._updateHud();
      // The header and dock change width as chip names and numbers arrive, which moves the highlighted control.
      if (this.tourActive) this._positionTourSpotlight();

      if (isRunning) setTimeout(() => requestAnimationFrame(tick), 240);
      else if (this.scene.gpuInfo.isSoftware) setTimeout(() => requestAnimationFrame(tick), 340);
      else if (intervalMs === Infinity) setTimeout(() => requestAnimationFrame(tick), 120);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  try {
    window.__pulsebench = new PulseBenchApp();
  } catch (err) {
    console.error(err);
    const hasWebGl2 = Boolean(document.createElement('canvas').getContext('webgl2'));
    $('startup-error-text').textContent = hasWebGl2
      ? `PulseBench could not start: ${err.message}. Reload the page, or try another browser.`
      : 'PulseBench needs WebGL 2, which this browser does not offer right now. Update the browser, turn on hardware acceleration in its settings, or try Chrome, Edge, Firefox or Safari 15 and newer.';
    $('startup-error').style.display = 'flex';
  }
});
