import { describeConditions, formatMetric, formatValue, getCompareRows, getRunMetrics } from './metrics.js';
import { checkCompareParity, formatRunResolutionTag, getRunSuiteMode } from './telemetry.js';

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawStudioBackground(ctx, W, H) {
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#090b10');
  bg.addColorStop(0.55, '#0c1018');
  bg.addColorStop(1, '#080a0f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(260, 120, 10, 260, 120, 520);
  glow.addColorStop(0, 'rgba(245, 166, 74, 0.085)');
  glow.addColorStop(1, 'rgba(245, 166, 74, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  roundRect(ctx, 24, 24, W - 48, H - 48, 20);
  ctx.stroke();

  const bar = ctx.createLinearGradient(48, 0, 420, 0);
  bar.addColorStop(0, '#e29b61');
  bar.addColorStop(1, 'rgba(245, 166, 74, 0)');
  ctx.fillStyle = bar;
  ctx.fillRect(48, 24, 380, 3);
}

function drawHeader(ctx, W, brandTitle, subtitle, rightTag, rightTagStyle = null) {
  const bx = 56;
  const by = 56;
  const bs = 38;
  ctx.save();
  roundRect(ctx, bx, by, bs, bs, 9);
  ctx.fillStyle = 'rgba(226, 155, 97, 0.11)';
  ctx.fill();
  ctx.strokeStyle = '#e29b61';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  const pts = [
    [7, 19],
    [11.5, 19],
    [14.8, 10.5],
    [18.8, 25.5],
    [22.2, 15.5],
    [25, 19],
    [29, 19],
  ];
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const x = bx + (px / 36) * bs;
    const y = by + (py / 36) * bs;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#e29b61';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#f4f6fa';
  ctx.font = '700 28px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(brandTitle, 108, 76);

  ctx.fillStyle = '#8b96a8';
  ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(subtitle.toUpperCase(), 108, 98);

  if (rightTag) {
    ctx.font = '600 14px "JetBrains Mono", ui-monospace, monospace';
    const tw = ctx.measureText(rightTag).width;
    const rbx = W - 56 - tw - 28;
    roundRect(ctx, rbx, 56, tw + 28, 36, 8);
    ctx.fillStyle = (rightTagStyle && rightTagStyle.bg) || 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = (rightTagStyle && rightTagStyle.border) || 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = (rightTagStyle && rightTagStyle.fg) || '#d7deea';
    ctx.fillText(rightTag, rbx + 14, 79);
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(56, 120);
  ctx.lineTo(W - 56, 120);
  ctx.stroke();
}

function drawFooter(ctx, W, H, leftText, suiteMode = 'gpu', live3d = false) {
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(56, H - 72);
  ctx.lineTo(W - 56, H - 72);
  ctx.stroke();

  ctx.fillStyle = '#8d96a5';
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(fitText(ctx, leftText, 1030), 56, H - 44);

  const right =
    suiteMode === 'cpu'
      ? `PULSEBENCH // CPU · WEBASSEMBLY COMPUTE · ${live3d ? 'LIVE 3D' : 'LAB LOCK'}`
      : suiteMode === 'soc'
        ? 'PULSEBENCH // SoC CONTENTION · WASM CPU + WEBGL 2.0 GPU'
        : 'PULSEBENCH // GPU · PBR + SSR + GTAO · WEBGL 2.0';
  const rw = ctx.measureText(right).width;
  ctx.fillText(right, W - 56 - rw, H - 44);
}

function drawTimelineChart(ctx, x, y, w, h, seriesList, heading) {
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(13, 17, 24, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const padL = 58;
  const padR = 24;
  const padT = 36;
  const padB = 26;
  const gw = w - padL - padR;
  const gh = h - padT - padB;

  ctx.fillStyle = '#96a2b5';
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(heading, x + 18, y + 23);

  let maxVal = 24;
  let hasAnyData = false;
  for (const s of seriesList) {
    const arr = s.data || [];
    if (arr.length > 0) hasAnyData = true;
    for (const v of arr) {
      if (v > maxVal) maxVal = v;
    }
  }
  maxVal = Math.min(400, Math.ceil(maxVal / 4) * 4 + 4);

  const yForMs = (ms) => y + padT + gh - (Math.min(ms, maxVal) / maxVal) * gh;

  const refs = [
    { ms: 16.67, label: '16.7ms (60)', color: 'rgba(245, 166, 74, 0.36)' },
    { ms: 8.33, label: '8.3ms (120)', color: 'rgba(76, 201, 230, 0.28)' },
  ];
  if (maxVal >= 36) {
    refs.push({ ms: 33.33, label: '33.3ms (30)', color: 'rgba(239, 83, 80, 0.3)' });
  }
  if (maxVal >= 90) {
    refs.push({ ms: 66.67, label: '66.7ms (15)', color: 'rgba(239, 83, 80, 0.25)' });
  }

  ctx.save();
  ctx.setLineDash([5, 5]);
  for (const r of refs) {
    if (r.ms > maxVal) continue;
    const ry = yForMs(r.ms);
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + padL, ry);
    ctx.lineTo(x + padL + gw, ry);
    ctx.stroke();

    ctx.fillStyle = '#7f8ba0';
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(r.label, x + padL + gw - 74, ry - 4);
  }
  ctx.restore();

  ctx.fillStyle = '#6c778b';
  ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(`${maxVal}ms`, x + 10, y + padT + 6);
  ctx.fillText(`${Math.round(maxVal / 2)}ms`, x + 10, y + padT + gh / 2 + 4);
  ctx.fillText('0ms', x + 20, y + padT + gh + 4);

  if (!hasAnyData) {
    ctx.fillStyle = '#7c879b';
    ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('NO FRAME-TIME SAMPLES RECORDED', x + padL + 24, y + padT + gh * 0.52);
    return;
  }

  for (const s of seriesList) {
    const rawData = s.data || [];
    if (rawData.length === 0) continue;
    const data = rawData.length === 1 ? [rawData[0], rawData[0]] : rawData;

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const px = x + padL + (i / (data.length - 1)) * gw;
      const py = yForMs(data[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    if (s.fill) {
      ctx.lineTo(x + padL + gw, y + padT + gh);
      ctx.lineTo(x + padL, y + padT + gh);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, y + padT, 0, y + padT + gh);
      grad.addColorStop(0, s.fill);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawCpuThroughputChart(ctx, x, y, w, h, seriesList) {
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(13, 17, 24, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const padL = 62;
  const padR = 24;
  const padT = 36;
  const padB = 26;
  const gw = w - padL - padR;
  const gh = h - padT - padB;

  ctx.fillStyle = '#96a2b5';
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('SUSTAINED CPU THROUGHPUT TIMELINE (GOPS · HIGHER & FLATTER IS BETTER)', x + 18, y + 23);

  let maxVal = 4;
  let hasAnyData = false;
  for (const s of seriesList) {
    const arr = s.data || [];
    if (arr.length > 0) hasAnyData = true;
    for (const v of arr) {
      if (v > maxVal) maxVal = v;
    }
  }
  maxVal = Math.ceil(maxVal * 1.18);

  const yForGops = (v) => y + padT + gh - (Math.max(0, Math.min(v, maxVal)) / maxVal) * gh;

  ctx.save();
  ctx.setLineDash([4, 5]);
  for (const frac of [0.25, 0.5, 0.75, 1.0]) {
    const gy = y + padT + gh * (1 - frac);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.beginPath();
    ctx.moveTo(x + padL, gy);
    ctx.lineTo(x + padL + gw, gy);
    ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = '#6c778b';
  ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(`${maxVal} G`, x + 12, y + padT + 6);
  ctx.fillText(`${(maxVal * 0.5).toFixed(1)} G`, x + 12, y + padT + gh / 2 + 4);
  ctx.fillText('0 G', x + 22, y + padT + gh + 4);

  if (!hasAnyData) {
    ctx.fillStyle = '#7c879b';
    ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('NO CPU THROUGHPUT SAMPLES RECORDED', x + padL + 24, y + padT + gh * 0.52);
    return;
  }

  for (const s of seriesList) {
    const data = s.data || [];
    if (data.length === 0) continue;
    const plot = data.length === 1 ? [data[0], data[0]] : data;

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < plot.length; i++) {
      const px = x + padL + (i / (plot.length - 1)) * gw;
      const py = yForGops(plot[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    if (s.fill) {
      ctx.lineTo(x + padL + gw, y + padT + gh);
      ctx.lineTo(x + padL, y + padT + gh);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, y + padT, 0, y + padT + gh);
      grad.addColorStop(0, s.fill);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();
  }
}

const timelineHeading = (run) =>
  run.testMode === 'uncapped' && Number.isFinite(run.gpuMs)
    ? 'GPU TIME PER FRAME (ms · LOWER & FLATTER IS BETTER)'
    : 'FRAME TIME (ms · LOWER & FLATTER IS BETTER)';

/** Shortens text to a pixel width, at a word break when there is one. */
export function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) end--;
  const cut = text.slice(0, end);
  const wordBreak = /\s/.test(text[end]) ? end : cut.lastIndexOf(' ');
  return `${(wordBreak > end / 2 ? cut.slice(0, wordBreak) : cut).replace(/[\s·(]+$/, '')}…`;
}

const METRIC_ACCENTS = ['#e29b61', '#f4f6fa', '#d8e0ee', '#4cc9e6'];

/** Example data must never pass for a real result once the picture leaves the app. */
function drawSampleWatermark(ctx, W, H) {
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.36);
  ctx.textAlign = 'center';
  ctx.font = '800 150px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(239, 83, 80, 0.26)';
  ctx.fillText('SAMPLE DATA', 0, 50);
  ctx.restore();
}

export async function renderSingleScorecardPng(run, fallbackThumbnail = '') {
  const W = 1600;
  const H = 900;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const mode = getRunSuiteMode(run);
  const usedWasm = run.usedWasm !== false;
  const engineTag = usedWasm ? 'WASM' : 'JS32';
  const wNameUpper = (run.workloadName || 'Benchmark').toUpperCase();
  const tLabelUpper = (run.tierLabel || 'Standard').toUpperCase();
  drawStudioBackground(ctx, W, H);

  const resShort = formatRunResolutionTag(run, true).toUpperCase();
  const brandTitle =
    mode === 'cpu' ? 'PULSEBENCH // CPU' : mode === 'soc' ? 'PULSEBENCH // SoC' : 'PULSEBENCH // GPU';
  const subtitle =
    mode === 'cpu'
      ? usedWasm
        ? 'CPU BENCHMARK SCORECARD // WEBASSEMBLY'
        : 'CPU BENCHMARK SCORECARD // JAVASCRIPT FALLBACK'
      : mode === 'soc'
        ? 'CPU + GPU COMBINED LOAD SCORECARD'
        : run.testMode === 'uncapped' ? 'GPU BENCHMARK SCORECARD // UNCAPPED' : 'GPU BENCHMARK SCORECARD // ON-SCREEN';
  const isVsyncRun = mode !== 'cpu' && Boolean(run.vsyncCapped);
  const vsyncHzLabel = run.vsyncHz || Math.round(run.avgFps || 60);
  const tag =
    mode === 'cpu'
      ? `${wNameUpper} · ${resShort}`
      : isVsyncRun
        ? `⚠ DISPLAY CAP (~${vsyncHzLabel} Hz) · ${tLabelUpper} · ${resShort}`
        : `${wNameUpper} · ${tLabelUpper} · ${resShort}`;
  const tagStyle = isVsyncRun
    ? { bg: 'rgba(226, 155, 97, 0.16)', border: 'rgba(226, 155, 97, 0.55)', fg: '#f4be8e' }
    : null;
  drawHeader(ctx, W, brandTitle, subtitle, tag, tagStyle);

  // Run title & hardware metadata row
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px "Inter", "Segoe UI", system-ui, sans-serif';
  const titleText = run.label || run.gpu || 'Benchmark Run';
  ctx.fillText(fitText(ctx, titleText, W - 112), 56, 174);

  ctx.fillStyle = '#8b96a8';
  ctx.font = '500 16px "JetBrains Mono", ui-monospace, monospace';
  const passText = run.passCount > 1 ? `${run.passCount}×${run.durationSec || 30}s` : `${run.durationSec || 30}s`;
  const metaLine =
    mode === 'cpu'
      ? `CHIP: ${run.gpu || 'CPU'}   ·   THREADS: ${run.activeThreads || 1}T ${engineTag}   ·   DURATION: ${passText}   ·   VIEWPORT: ${run.tierLabel || 'Lab Lock'}`
      : mode === 'soc'
        ? `SoC: ${run.gpu || 'SoC'}   ·   LOAD: ${run.activeThreads || 4}T ${engineTag} + ${formatRunResolutionTag(run, false)}   ·   DURATION: ${passText}`
        : `GPU: ${run.gpu || 'GPU'}   ·   RES: ${formatRunResolutionTag(run, false)}   ·   DURATION: ${passText}   ·   FRAMES: ${(run.totalFrames || 0).toLocaleString()}`;
  ctx.fillText(fitText(ctx, metaLine, W - 112), 56, 204);

  // Left Panel: 3D Scene Preview + Big Score Overlay
  const leftX = 56;
  const leftY = 230;
  const leftW = 640;
  const leftH = 566;

  roundRect(ctx, leftX, leftY, leftW, leftH, 16);
  ctx.fillStyle = '#0d1118';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const thumb = await loadImage(run.thumbnail || fallbackThumbnail);
  if (thumb) {
    ctx.save();
    roundRect(ctx, leftX + 2, leftY + 2, leftW - 4, 380, 14);
    ctx.clip();
    const imgRatio = thumb.width / Math.max(1, thumb.height);
    const boxRatio = (leftW - 4) / 380;
    let dw = leftW - 4;
    let dh = 380;
    let dx = leftX + 2;
    let dy = leftY + 2;
    if (imgRatio > boxRatio) {
      dw = 380 * imgRatio;
      dx = leftX + 2 - (dw - (leftW - 4)) / 2;
    } else {
      dh = (leftW - 4) / imgRatio;
      dy = leftY + 2 - (dh - 380) / 2;
    }
    ctx.drawImage(thumb, dx, dy, dw, dh);

    const fade = ctx.createLinearGradient(0, leftY + 220, 0, leftY + 382);
    fade.addColorStop(0, 'rgba(13, 17, 24, 0)');
    fade.addColorStop(1, 'rgba(13, 17, 24, 1)');
    ctx.fillStyle = fade;
    ctx.fillRect(leftX, leftY + 220, leftW, 165);
    ctx.restore();
  }

  if (isVsyncRun) {
    const bText = `⚠ HELD BACK BY THE ~${vsyncHzLabel} Hz DISPLAY`;
    ctx.font = '700 12px "JetBrains Mono", ui-monospace, monospace';
    const bw = Math.ceil(ctx.measureText(bText).width) + 26;
    roundRect(ctx, leftX + 20, leftY + 18, bw, 32, 8);
    ctx.fillStyle = 'rgba(18, 14, 10, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 155, 97, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#f4be8e';
    ctx.fillText(bText, leftX + 33, leftY + 38);
  }

  // Hero Score block (measured dynamically so neither heroLabel nor large scores ever collide with the Watts badge!)
  const hasWattsBadge = Boolean(run.watts && run.watts > 0);
  ctx.fillStyle = '#9aa6ba';
  ctx.font = '600 14px "JetBrains Mono", ui-monospace, monospace';
  const heroLabel =
    mode === 'cpu'
      ? run.workloadId === 'single' || run.sandboxSingleThread || (run.activeThreads || 1) <= 1
        ? 'SINGLE-CORE CPU SCORE'
        : 'MULTI-CORE CPU SCORE'
      : mode === 'soc'
        ? hasWattsBadge
          ? 'COMBINED SoC BENCHMARK SCORE'
          : `COMBINED SoC SCORE (GPU ${(run.gpuScore || 0).toLocaleString()} · CPU ${(run.cpuScore || 0).toLocaleString()})`
        : 'GPU BENCHMARK SCORE';
  ctx.fillText(heroLabel, leftX + 28, leftY + 422);

  const scoreStr = (run.score || 0).toLocaleString();
  const maxScoreW = hasWattsBadge ? leftW - 284 : leftW - 56;
  let scoreFontPx = 82;
  ctx.font = `800 ${scoreFontPx}px "JetBrains Mono", ui-monospace, monospace`;
  while (scoreFontPx > 50 && ctx.measureText(scoreStr).width > maxScoreW) {
    scoreFontPx -= 4;
    ctx.font = `800 ${scoreFontPx}px "JetBrains Mono", ui-monospace, monospace`;
  }
  ctx.fillStyle = '#e29b61';
  ctx.fillText(scoreStr, leftX + 26, leftY + 510);

  // Optional Efficiency (Watts) badge
  if (hasWattsBadge) {
    const primaryEff =
      mode === 'cpu'
        ? `${((run.intGops || run.totalGops || 0) / run.watts).toFixed(2)} GOPS/W`
        : `${((run.avgFps || 0) / run.watts).toFixed(2)} FPS/W`;
    const scorePerW = Math.round((run.score || 0) / run.watts).toLocaleString();
    const bx = leftX + leftW - 236;
    const by = leftY + 412;
    roundRect(ctx, bx, by, 208, 124, 12);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.1)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#34d399';
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(`POWER · ${Number(run.watts).toFixed(1)}W`, bx + 16, by + 28);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(primaryEff, bx + 16, by + 72);

    ctx.fillStyle = '#a7f3d0';
    ctx.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(`${scorePerW} PTS/W`, bx + 16, by + 104);

    if (mode === 'soc') {
      ctx.fillStyle = '#8b96a8';
      ctx.font = '500 12px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(
        `GPU ${(run.gpuScore || 0).toLocaleString()} PTS · CPU ${(run.cpuScore || 0).toLocaleString()} PTS`,
        leftX + 28,
        leftY + 546
      );
    }
  } else if (run.notes) {
    ctx.fillStyle = '#8b96a8';
    ctx.font = '500 14px "Inter", system-ui, sans-serif';
    ctx.fillText(fitText(ctx, run.notes, leftW - 56), leftX + 28, leftY + 546);
  } else if (isVsyncRun) {
    ctx.fillStyle = '#e6ad7a';
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(`NOTE: REAL GPU SPEED IS HIGHER · USE THE UNCAPPED TEST`, leftX + 28, leftY + 546);
  }

  // Right panel: metric cards + timeline chart
  const rightX = 724;
  const rightW = W - rightX - 56;
  const cardGap = 16;
  const metrics = getRunMetrics(run);
  const columns = Math.ceil(metrics.length / 2);
  const cardW = (rightW - cardGap * (columns - 1)) / columns;
  const cardH = 128;

  metrics.forEach((metric, idx) => {
    const cx = rightX + (idx % columns) * (cardW + cardGap);
    const cy = leftY + Math.floor(idx / columns) * (cardH + cardGap);
    const value = formatValue(metric.value, metric.digits);

    roundRect(ctx, cx, cy, cardW, cardH, 14);
    ctx.fillStyle = 'rgba(18, 22, 30, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#8b96a8';
    ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(metric.label, cx + 18, cy + 32, cardW - 30);

    ctx.fillStyle = METRIC_ACCENTS[idx % METRIC_ACCENTS.length];
    ctx.font = `700 ${value.length >= 6 || columns > 3 ? 32 : 42}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillText(value, cx + 18, cy + 90);

    const valueW = ctx.measureText(value).width;
    ctx.fillStyle = '#7d889c';
    ctx.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
    if (metric.value !== null) ctx.fillText(metric.unit, cx + 24 + valueW, cy + 88, cardW - valueW - 32);
  });

  if (mode === 'cpu') {
    drawCpuThroughputChart(ctx, rightX, leftY + cardH * 2 + cardGap * 2 + 8, rightW, 286, [
      { data: run.timelineGops || run.bucketsGops || [], color: '#e29b61', fill: 'rgba(245, 166, 74, 0.22)' },
    ]);
  } else {
    drawTimelineChart(ctx, rightX, leftY + cardH * 2 + cardGap * 2 + 8, rightW, 286, [
      { data: run.timelineMs || [], color: '#e29b61', fill: 'rgba(245, 166, 74, 0.22)' },
    ], timelineHeading(run));
  }

  const dateStr = new Date(run.timestamp || Date.now()).toLocaleString();
  drawFooter(ctx, W, H, `${describeConditions(run)} · ${dateStr}`.toUpperCase(), mode, run.viewportMode === 'live15');
  if (run.isSample) drawSampleWatermark(ctx, W, H);

  return canvas.toDataURL('image/png');
}

export async function renderComparisonScorecardPng(runA, runB) {
  const W = 1600;
  const H = 900;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const mode = getRunSuiteMode(runA);
  const modeB = getRunSuiteMode(runB);
  drawStudioBackground(ctx, W, H);
  const parity = checkCompareParity(runA, runB);
  const clean = parity.matched && parity.cautions.length === 0;
  const parityTag = `${parity.badgeText} · ${fitText({ measureText: (s) => ({ width: s.length }) }, clean ? parity.detailText : parity.cautions[0] || parity.detailText, 48)}`.toUpperCase();
  const parityStyle = clean
    ? { bg: 'rgba(56, 211, 153, 0.12)', border: 'rgba(56, 211, 153, 0.45)', fg: '#6ee7b7' }
    : { bg: 'rgba(226, 155, 97, 0.14)', border: 'rgba(226, 155, 97, 0.5)', fg: '#f2b785' };
  const brandTitle =
    mode !== modeB
      ? 'PULSEBENCH // SUITE'
      : mode === 'cpu'
        ? 'PULSEBENCH // CPU'
        : mode === 'soc'
          ? 'PULSEBENCH // SoC'
          : 'PULSEBENCH // GPU';
  drawHeader(ctx, W, brandTitle, 'A/B PERFORMANCE COMPARISON // RUN A vs RUN B', parityTag, parityStyle);

  const drawLegendCard = (x, y, w, badge, color, run) => {
    roundRect(ctx, x, y, w, 82, 12);
    ctx.fillStyle = 'rgba(18, 22, 30, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = color;
    roundRect(ctx, x + 16, y + 16, 6, 50, 3);
    ctx.fill();

    ctx.fillStyle = color;
    ctx.font = '700 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(badge, x + 36, y + 32);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px "Inter", system-ui, sans-serif';
    ctx.fillText(fitText(ctx, run.label || run.gpu || 'Run', w - 60), x + 36, y + 58);

    ctx.fillStyle = '#7f8ba0';
    ctx.font = '500 12px "JetBrains Mono", ui-monospace, monospace';
    const sub = `${run.gpu || 'Hardware'} · ${run.tierLabel || 'Standard'} · ${formatRunResolutionTag(run, true)}${run.watts ? ` · ${run.watts}W` : ''}`;
    ctx.fillText(`${sub} · ${describeConditions(run)}`, x + 36, y + 75, w - 52);
  };

  drawLegendCard(56, 140, 728, 'RUN A · BASELINE', '#e29b61', runA);
  drawLegendCard(816, 140, 728, 'RUN B · COMPARISON', '#4cc9e6', runB);

  if (mode !== modeB) {
    roundRect(ctx, 56, 252, W - 112, 536, 16);
    ctx.fillStyle = 'rgba(18, 22, 30, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 155, 97, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#f2b785';
    ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('INCOMPATIBLE SUITE MODES SELECTED', 104, 340);
    ctx.fillStyle = '#c8d2e2';
    ctx.font = '500 16px "Inter", system-ui, sans-serif';
    ctx.fillText(
      `Run A is a ${mode.toUpperCase()} benchmark while Run B is a ${modeB.toUpperCase()} benchmark. Select two runs from the same suite mode for valid A/B deltas.`,
      104,
      382
    );
    drawFooter(ctx, W, H, 'CROSS-MODE SELECTION · SELECT MATCHING SUITE RUNS', mode);
    return canvas.toDataURL('image/png');
  }

  const rows = getCompareRows(runA, runB);
  const deltaCards = rows.filter((row) => row.judged).slice(0, 5);

  const dGap = 16;
  const dW = (W - 112 - dGap * (deltaCards.length - 1)) / deltaCards.length;
  deltaCards.forEach((d, idx) => {
    const dx = 56 + idx * (dW + dGap);
    const dy = 240;
    const { deltaPct, marginPct, verdict } = d.judged;

    roundRect(ctx, dx, dy, dW, 92, 12);
    ctx.fillStyle = 'rgba(15, 19, 27, 0.95)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#8b96a8';
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(`${d.label} DELTA`, dx + 18, dy + 25);

    ctx.fillStyle = { noise: '#c6d0e0', better: '#34d399', worse: '#ef5350' }[verdict];
    ctx.font = '800 30px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(`${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}%`, dx + 18, dy + 59);

    ctx.fillStyle = '#7f8ba0';
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(verdict === 'noise' ? `WITHIN NOISE (±${marginPct}%)` : `${verdict.toUpperCase()} · NOISE ±${marginPct}%`, dx + 18, dy + 79);
  });

  const barsX = 56;
  const barsY = 352;
  const barsW = 680;
  const barsH = 446;

  roundRect(ctx, barsX, barsY, barsW, barsH, 14);
  ctx.fillStyle = 'rgba(13, 17, 24, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const rowH = (barsH - 36) / rows.length;
  rows.forEach((r, idx) => {
    const ry = barsY + 20 + idx * rowH;
    const maxV = Math.max(r.a || 0, r.b || 0, 0.001) * 1.08;
    const trackX = barsX + 132;
    const trackW = barsW - 266;
    const barThick = rows.length >= 7 ? 11 : 14;
    const rowOffB = rows.length >= 7 ? 22 : 28;

    ctx.fillStyle = '#9aa6ba';
    ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(r.label, barsX + 20, ry + 23);

    roundRect(ctx, trackX, ry + 6, Math.max(8, (r.a / maxV) * trackW), barThick, 4);
    ctx.fillStyle = '#f5a64a';
    ctx.fill();
    ctx.fillStyle = '#f5cfa0';
    ctx.font = '600 12.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(formatMetric({ ...r, value: r.a }), trackX + trackW + 14, ry + 6 + barThick - 2);

    roundRect(ctx, trackX, ry + rowOffB, Math.max(8, (r.b / maxV) * trackW), barThick, 4);
    ctx.fillStyle = '#4cc9e6';
    ctx.fill();
    ctx.fillStyle = '#b4ecf8';
    ctx.fillText(formatMetric({ ...r, value: r.b }), trackX + trackW + 14, ry + rowOffB + barThick - 2);
  });

  if (mode === 'cpu') {
    drawCpuThroughputChart(ctx, 760, 352, W - 760 - 56, 446, [
      { data: runA.timelineGops || runA.bucketsGops || [], color: '#f5a64a', fill: 'rgba(245, 166, 74, 0.14)' },
      { data: runB.timelineGops || runB.bucketsGops || [], color: '#4cc9e6', fill: 'rgba(76, 201, 230, 0.14)' },
    ]);
  } else {
    drawTimelineChart(ctx, 760, 352, W - 760 - 56, 446, [
      { data: runA.timelineMs || [], color: '#f5a64a', fill: 'rgba(245, 166, 74, 0.14)' },
      { data: runB.timelineMs || [], color: '#4cc9e6', fill: 'rgba(76, 201, 230, 0.14)' },
    ], timelineHeading(runA));
  }

  drawFooter(ctx, W, H, 'RUN B SHOWN RELATIVE TO RUN A BASELINE · GENERATED BY PULSEBENCH', mode, runA.viewportMode === 'live15');
  if (runA.isSample || runB.isSample) drawSampleWatermark(ctx, W, H);
  return canvas.toDataURL('image/png');
}

export function triggerPngDownload(dataUrl, filename) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
