import {
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DataTexture,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  Object3D,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createBrushedMetalTextures, createFcBgaSubstrateTextures } from './textures.js';

/**
 * Exact mechanical specification for the Open-Frame Cutaway Copper-Coldplate CPU Validation Fixture.
 * Exported so automated Node.js Design Rule Checks (DRC) can mathematically verify 0.000mm component overlap.
 */
export const CPU_FIXTURE_SPEC = {
  plexiY: -0.22,
  deck: { w: 8.6, d: 7.6, h: 0.002, y0: -0.219 },
  feet: {
    positions: [
      [-2.15, -2.15],
      [2.15, -2.15],
      [-2.15, 2.15],
      [2.15, 2.15],
    ],
    radius: 0.28,
    y0: -0.22,
    y1: 0.06,
  },
  frame: {
    outerW: 5.2,
    outerD: 5.2,
    innerW: 3.76,
    innerD: 3.76,
    y0: 0.06,
    pocketFloorY: 0.18,
    y1: 0.56,
  },
  spider: {
    hubW: 2.58,
    hubD: 2.58,
    y0: 0.18,
    y1: 0.3,
    postCoords: [
      [-1.44, -1.44, true], // rear-left (supports coldplate)
      [1.44, -1.44, true], // rear-right (supports coldplate)
      [-1.44, 1.44, true], // front-left (supports coldplate)
      [1.44, 1.44, false], // front-right foreground (unbolted empty threaded boss for unobstructed cutaway sightline)
    ],
    bossRadius: 0.28,
    springOuterR: 0.183,
  },
  lgaGrid: {
    span: 2.12,
    yCenter: 0.333,
    maxPinR: 0.029,
  },
  pkg: {
    subW: 2.32,
    subD: 2.32,
    subY0: 0.365,
    subY1: 0.465,
    stiffOuter: 2.26,
    stiffInner: 1.86,
    stiffY1: 0.51,
    underfillW: 1.4,
    underfillD: 1.28,
    underfillY1: 0.501,
    dieW: 1.28,
    dieD: 1.16,
    dieY0: 0.465,
    dieY1: 0.552,
  },
  thermocouples: [
    {
      id: 'TC1_FL',
      pad: [-0.81, 0.474, 0.44],
      points: [
        [-0.81, 0.495, 0.48],
        [-0.8, 0.62, 0.88],
        [-0.81, 0.72, 1.85],
        [-0.86, 0.66, 2.68],
        [-1.08, 0.14, 2.88],
        [-1.26, -0.145, 3.08],
      ],
    },
    {
      id: 'TC2_FR',
      pad: [0.44, 0.474, 0.77],
      points: [
        [0.45, 0.495, 0.8],
        [0.52, 0.62, 0.96],
        [0.66, 0.72, 1.85],
        [0.78, 0.66, 2.68],
        [1.02, 0.14, 2.88],
        [1.22, -0.145, 3.08],
      ],
    },
    {
      id: 'TC3_RL',
      pad: [-0.81, 0.474, -0.44],
      points: [
        [-0.83, 0.495, -0.45],
        [-0.96, 0.62, -0.5],
        [-1.85, 0.72, -0.64],
        [-2.68, 0.66, -0.78],
        [-2.94, 0.14, -0.95],
        [-3.18, -0.145, -1.12],
      ],
    },
    {
      id: 'TC4_RR',
      pad: [0.81, 0.474, -0.44],
      points: [
        [0.83, 0.495, -0.45],
        [0.96, 0.62, -0.5],
        [1.85, 0.72, -0.64],
        [2.68, 0.66, -0.78],
        [2.94, 0.14, -0.95],
        [3.18, -0.145, -1.12],
      ],
    },
  ],
  coldplate: {
    halfSpan: 1.72,
    pocketHalf: 1.18,
    cutX: 0.06,
    cutZ: 0.06,
    pedestalHalf: 0.68,
    pedestalY0: 0.99,
    baseY0: 1.04,
    baseY1: 1.15,
    rimY1: 1.45,
    finY0: 1.15,
    finY1: 1.444,
    heatpipeY0: 1.452,
    heatpipePoints: [
      [-0.1, 1.512, -0.12],
      [-0.04, 1.512, -0.78],
      [0.03, 1.514, -1.46],
      [0.09, 1.516, -2.14],
    ],
  },
};

/**
 * Deterministically enumerates perimeter 01005 decoupling MLCC positions inside the CPU substrate moat,
 * strictly respecting underfill, stiffener rim, and thermocouple Kelvin pad keep-outs.
 */
export function generateCpuSubstrateMlccs(rows = 2) {
  const list = [];
  const pads = CPU_FIXTURE_SPEC.thermocouples.map((t) => t.pad);
  const clearOfPads = (x, z) => pads.every(([px, , pz]) => Math.hypot(x - px, z - pz) >= 0.145);

  const rowOffsets = rows >= 2 ? [0.76, 0.855] : [0.8];

  // North & South moat strips (along X)
  for (const rOff of rowOffsets) {
    for (const signZ of [-1, 1]) {
      const z = signZ * rOff;
      for (let x = -0.64; x <= 0.6401; x += 0.115) {
        if (clearOfPads(x, z)) {
          list.push({ x: Number(x.toFixed(4)), y: CPU_FIXTURE_SPEC.pkg.subY1, z: Number(z.toFixed(4)), rotY: 0, len: 0.068, wid: 0.036, hgt: 0.035 });
        }
      }
    }
  }

  // West & East moat strips (along Z, strictly avoiding north/south strip corners)
  const sideOffsets = rows >= 2 ? [0.78, 0.865] : [0.815];
  for (const rOff of sideOffsets) {
    for (const signX of [-1, 1]) {
      const x = signX * rOff;
      for (let z = -0.58; z <= 0.5801; z += 0.115) {
        if (clearOfPads(x, z)) {
          list.push({
            x: Number(x.toFixed(4)),
            y: CPU_FIXTURE_SPEC.pkg.subY1,
            z: Number(z.toFixed(4)),
            rotY: Math.PI / 2,
            len: 0.068,
            wid: 0.036,
            hgt: 0.035,
          });
        }
      }
    }
  }

  return list;
}

function heightCanvasToNormal(heightCanvas, strength = 2.2, maxAnisotropy = 8) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  const scale = strength / 255;

  for (let y = 0; y < h; y++) {
    const ym1 = ((y - 1 + h) % h) * w;
    const y0 = y * w;
    const yp1 = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const xm1 = (x - 1 + w) % w;
      const xp1 = (x + 1) % w;
      const tl = src[(ym1 + xm1) << 2];
      const t = src[(ym1 + x) << 2];
      const tr = src[(ym1 + xp1) << 2];
      const l = src[(y0 + xm1) << 2];
      const r = src[(y0 + xp1) << 2];
      const bl = src[(yp1 + xm1) << 2];
      const b = src[(yp1 + x) << 2];
      const br = src[(yp1 + xp1) << 2];
      const dX = tr + (r << 1) + br - (tl + (l << 1) + bl);
      const dY = bl + (b << 1) + br - (tl + (t << 1) + tr);
      const nx = -dX * scale;
      const ny = dY * scale;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const idx = (y0 + x) << 2;
      out[idx] = ((nx * inv * 0.5 + 0.5) * 255 + 0.5) | 0;
      out[idx + 1] = ((ny * inv * 0.5 + 0.5) * 255 + 0.5) | 0;
      out[idx + 2] = ((inv * 0.5 + 0.5) * 255 + 0.5) | 0;
      out[idx + 3] = 255;
    }
  }
  const tex = new DataTexture(out, w, h, RGBAFormat);
  tex.flipY = true;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates Transparent Laser-Etched Optical Calibration Reticle Overlay
 * (Sits flush over the infinite glossy black plexiglass Reflector floor so real planar reflections shine through with ZERO slab cutoff!)
 */
function createCalibrationDeckTextures(maxAnisotropy = 16) {
  const S = 1536;
  const albedoC = document.createElement('canvas');
  albedoC.width = S;
  albedoC.height = S;
  const actx = albedoC.getContext('2d');

  // Fully transparent background so the real glossy black plexiglass planar reflector shows 100% unobstructed!
  actx.clearRect(0, 0, S, S);

  const deckW = CPU_FIXTURE_SPEC.deck.w;
  const deckD = CPU_FIXTURE_SPEC.deck.d;
  const toU = (x) => ((x + deckW / 2) / deckW) * S;
  const toV = (z) => ((z + deckD / 2) / deckD) * S;

  // Delicate radial alpha falloff near outer perimeter so etched grid lines dissolve smoothly into the obsidian mirror
  actx.strokeStyle = 'rgba(182, 200, 224, 0.09)';
  actx.lineWidth = 1.1;
  for (let x = -3.6; x <= 3.601; x += 0.4) {
    actx.beginPath();
    actx.moveTo(toU(x), toV(-3.2));
    actx.lineTo(toU(x), toV(3.2));
    actx.stroke();
  }
  for (let z = -3.2; z <= 3.201; z += 0.4) {
    actx.beginPath();
    actx.moveTo(toU(-3.6), toV(z));
    actx.lineTo(toU(3.6), toV(z));
    actx.stroke();
  }

  const strokeEtch = (fn, alpha = 0.28, width = 1.6) => {
    actx.strokeStyle = `rgba(212, 224, 240, ${alpha})`;
    actx.lineWidth = width;
    fn(actx);
  };

  strokeEtch((ctx) => {
    ctx.strokeRect(toU(-2.82), toV(-2.82), toU(2.82) - toU(-2.82), toV(2.82) - toV(-2.82));
  }, 0.25, 1.7);

  // Vernier millimeter graduation ticks around socket perimeter
  strokeEtch((ctx) => {
    ctx.beginPath();
    for (let v = -2.4; v <= 2.401; v += 0.15) {
      const major = Math.abs(Math.round(v / 0.6) * 0.6 - v) < 0.02;
      const tickLen = major ? 0.22 : 0.11;
      ctx.moveTo(toU(v), toV(2.82));
      ctx.lineTo(toU(v), toV(2.82 + tickLen));
      ctx.moveTo(toU(v), toV(-2.82));
      ctx.lineTo(toU(v), toV(-2.82 - tickLen));
      ctx.moveTo(toU(2.82), toV(v));
      ctx.lineTo(toU(2.82 + tickLen), toV(v));
      ctx.moveTo(toU(-2.82), toV(v));
      ctx.lineTo(toU(-2.82 - tickLen), toV(v));
    }
    ctx.moveTo(toU(-3.75), toV(0));
    ctx.lineTo(toU(-2.85), toV(0));
    ctx.moveTo(toU(2.85), toV(0));
    ctx.lineTo(toU(3.75), toV(0));
    ctx.moveTo(toU(0), toV(-3.35));
    ctx.lineTo(toU(0), toV(-2.85));
    ctx.moveTo(toU(0), toV(2.85));
    ctx.lineTo(toU(0), toV(3.35));
    ctx.stroke();
  }, 0.32, 1.5);

  // Corner optical alignment crosshairs
  for (const [cx, cz] of [
    [-3.25, -2.95],
    [3.25, -2.95],
    [-3.25, 2.95],
    [3.25, 2.95],
  ]) {
    strokeEtch((ctx) => {
      ctx.beginPath();
      ctx.arc(toU(cx), toV(cz), 17, 0, Math.PI * 2);
      ctx.moveTo(toU(cx) - 25, toV(cz));
      ctx.lineTo(toU(cx) + 25, toV(cz));
      ctx.moveTo(toU(cx), toV(cz) - 25);
      ctx.lineTo(toU(cx), toV(cz) + 25);
      ctx.stroke();
    }, 0.3, 1.4);
  }

  // Crisp technical typography laser-etched into the black plexiglass surface
  actx.fillStyle = 'rgba(205, 220, 238, 0.34)';
  actx.font = '600 20px "JetBrains Mono", monospace';
  actx.fillText('PULSEBENCH // CPU THERMAL & SILICON VALIDATION RIG REV.4', toU(-3.55), toV(3.26));
  actx.font = '500 16px "JetBrains Mono", monospace';
  actx.fillText('C11000 SKIVED MICRO-CHANNEL COLDPLATE · 270° QUARTER CUTAWAY', toU(-3.55), toV(-3.12));
  actx.fillText('KELVIN TC-K1..K4', toU(2.15), toV(3.26));

  // Mask out outer boundary smoothly using destination-in radial alpha gradient so ZERO square border can ever appear
  actx.globalCompositeOperation = 'destination-in';
  const alphaMask = actx.createRadialGradient(S * 0.5, S * 0.5, S * 0.25, S * 0.5, S * 0.5, S * 0.49);
  alphaMask.addColorStop(0, 'rgba(255, 255, 255, 1)');
  alphaMask.addColorStop(0.76, 'rgba(255, 255, 255, 0.92)');
  alphaMask.addColorStop(1, 'rgba(255, 255, 255, 0)');
  actx.fillStyle = alphaMask;
  actx.fillRect(0, 0, S, S);
  actx.globalCompositeOperation = 'source-over';

  const map = new CanvasTexture(albedoC);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  return { map };
}

/**
 * Generates High-Detail CNC Fly-Cut & Brushed C11000 Electrolytic Copper Textures
 * (Gives the 3D copper coldplate authentic machined toolpath grain, warm tonal variation, and crisp specular breakup!)
 */
function createMachinedCopperTextures(maxAnisotropy = 16) {
  const S = 512;
  const albedoC = document.createElement('canvas');
  const heightC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  [albedoC, heightC, roughC].forEach((c) => {
    c.width = S;
    c.height = S;
  });

  const actx = albedoC.getContext('2d');
  const hctx = heightC.getContext('2d');
  const rctx = roughC.getContext('2d');

  // Uniform rich C11000 copper base + periodic sinusoidal bands (zero non-periodic diagonal seams!)
  actx.fillStyle = '#c97047';
  actx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) {
    const band = Math.sin((y / S) * Math.PI * 4) * 10;
    const r = Math.min(255, Math.max(0, Math.round(202 + band)));
    const g = Math.min(255, Math.max(0, Math.round(113 + band * 0.72)));
    const b = Math.min(255, Math.max(0, Math.round(72 + band * 0.55)));
    actx.fillStyle = `rgb(${r},${g},${b})`;
    actx.fillRect(0, y, S, 2);
  }

  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, S, S);

  rctx.fillStyle = '#383838'; // ~0.22 base roughness
  rctx.fillRect(0, 0, S, S);

  // Fine linear brushed grain + subtle CNC fly-cutter arc toolpaths
  let seed = 0x51c099a3;
  const rand = () => {
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >>> 17; seed >>>= 0;
    seed ^= seed << 5; seed >>>= 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 560; i++) {
    const y = rand() * S;
    const bright = rand() > 0.48;
    const alpha = 0.03 + rand() * 0.055;
    actx.strokeStyle = bright ? `rgba(248, 178, 140, ${alpha})` : `rgba(128, 56, 30, ${alpha})`;
    actx.lineWidth = 0.7 + rand() * 1.3;
    actx.beginPath();
    actx.moveTo(0, y);
    actx.lineTo(S, y);
    actx.stroke();

    const hTone = bright ? 146 + Math.round(rand() * 32) : 110 - Math.round(rand() * 28);
    hctx.strokeStyle = `rgb(${hTone},${hTone},${hTone})`;
    hctx.lineWidth = 0.8 + rand() * 1.1;
    hctx.beginPath();
    hctx.moveTo(0, y);
    hctx.lineTo(S, y);
    hctx.stroke();

    const rTone = bright ? 40 + Math.round(rand() * 16) : 64 + Math.round(rand() * 20);
    rctx.strokeStyle = `rgb(${rTone},${rTone},${rTone})`;
    rctx.lineWidth = 1.0;
    rctx.beginPath();
    rctx.moveTo(0, y);
    rctx.lineTo(S, y);
    rctx.stroke();
  }

  // Subtle concentric CNC face-mill arc passes centered inside the tile
  for (let k = 0; k < 28; k++) {
    const r = 36 + k * 14;
    actx.strokeStyle = k % 2 === 0 ? 'rgba(245, 174, 136, 0.032)' : 'rgba(130, 58, 32, 0.032)';
    actx.lineWidth = 1.2;
    actx.beginPath();
    actx.arc(S * 0.5, S * 0.5, r, 0, Math.PI * 2);
    actx.stroke();

    hctx.strokeStyle = k % 2 === 0 ? 'rgba(156,156,156,0.26)' : 'rgba(104,104,104,0.26)';
    hctx.lineWidth = 1.2;
    hctx.beginPath();
    hctx.arc(S * 0.5, S * 0.5, r, 0, Math.PI * 2);
    hctx.stroke();
  }

  const map = new CanvasTexture(albedoC);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = MirroredRepeatWrapping;
  map.wrapT = MirroredRepeatWrapping;
  map.repeat.set(1.25, 1.25);
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new CanvasTexture(roughC);
  roughnessMap.wrapS = MirroredRepeatWrapping;
  roughnessMap.wrapT = MirroredRepeatWrapping;
  roughnessMap.repeat.set(1.25, 1.25);
  roughnessMap.anisotropy = maxAnisotropy;

  const normalMap = heightCanvasToNormal(heightC, 1.35, maxAnisotropy);
  normalMap.wrapS = MirroredRepeatWrapping;
  normalMap.wrapT = MirroredRepeatWrapping;
  normalMap.repeat.set(1.25, 1.25);

  return { map, normalMap, roughnessMap };
}

/**
 * Generates 2048x2048 Bare Octa-Core Monocrystalline <100> CPU Die Floorplan Textures
 * (1x Large Prime Core + 5x Performance Cores + 2x Efficiency Cores + Shared L3 SRAM Cache + Thermal Emissive Map)
 */
function createCpuDieLithographyTextures(maxAnisotropy = 16) {
  const S = 1024;
  const albedoC = document.createElement('canvas');
  const heightC = document.createElement('canvas');
  const iridC = document.createElement('canvas');
  const emissiveC = document.createElement('canvas');
  [albedoC, heightC, iridC, emissiveC].forEach((c) => {
    c.width = S;
    c.height = S;
  });

  const actx = albedoC.getContext('2d');
  const hctx = heightC.getContext('2d');
  const ictx = iridC.getContext('2d');
  const ectx = emissiveC.getContext('2d');

  // Mirror-polished dark <100> silicon wafer base
  actx.fillStyle = '#181d25';
  actx.fillRect(0, 0, S, S);
  hctx.fillStyle = '#707070';
  hctx.fillRect(0, 0, S, S);
  ictx.fillStyle = '#141414';
  ictx.fillRect(0, 0, S, S);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, S, S);

  // Outer silicon scribe / seal ring
  actx.strokeStyle = '#384354';
  actx.lineWidth = 14;
  actx.strokeRect(24, 24, S - 48, S - 48);

  const drawSiliconBlock = (x, y, w, h, kind = 'pcore') => {
    const baseTone =
      kind === 'prime'
        ? '#282321'
        : kind === 'pcore'
          ? '#232832'
          : kind === 'ecore'
            ? '#1f262e'
            : kind === 'sram'
              ? '#1c2430'
              : '#22262d';

    actx.fillStyle = baseTone;
    actx.fillRect(x, y, w, h);
    actx.strokeStyle = '#3f4a5c';
    actx.lineWidth = 2.5;
    actx.strokeRect(x, y, w, h);

    hctx.fillStyle = '#9e9e9e';
    hctx.fillRect(x + 2, y + 2, w - 4, h - 4);

    // Thin-film interference diffraction grating density + thermal hotspot profile
    const iridVal = kind === 'sram' ? 235 : kind === 'prime' ? 210 : kind === 'pcore' ? 175 : 135;
    ictx.fillStyle = `rgb(${iridVal},${iridVal},${iridVal})`;
    ictx.fillRect(x + 4, y + 4, w - 8, h - 8);

    if (kind === 'prime' || kind === 'pcore' || kind === 'ecore') {
      const heatAlpha = kind === 'prime' ? 0.95 : kind === 'pcore' ? 0.72 : 0.45;
      const g = ectx.createRadialGradient(x + w * 0.5, y + h * 0.5, 6, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.62);
      g.addColorStop(0, `rgba(255, 138, 62, ${heatAlpha})`);
      g.addColorStop(0.58, `rgba(214, 78, 28, ${heatAlpha * 0.52})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ectx.fillStyle = g;
      ectx.fillRect(x, y, w, h);
    }

    // Internal micro-architectural execution units, register files & SRAM macro cells
    const cols = kind === 'sram' ? 8 : kind === 'prime' ? 5 : 4;
    const rows = kind === 'sram' ? 4 : kind === 'prime' ? 5 : 4;
    const pad = 7;
    const cw = (w - pad * (cols + 1)) / cols;
    const ch = (h - pad * (rows + 1)) / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = x + pad + c * (cw + pad);
        const cy = y + pad + r * (ch + pad);
        actx.fillStyle = (r + c) % 2 === 0 ? '#2c3543' : '#232a35';
        actx.fillRect(cx, cy, cw, ch);

        // Sub-micron metal interconnect pitch lines
        actx.fillStyle = 'rgba(205, 175, 135, 0.14)';
        const step = kind === 'sram' ? 3 : 4;
        for (let s = 2; s < cw - 2; s += step) {
          actx.fillRect(cx + s, cy + 2, 1, ch - 4);
        }
        hctx.fillStyle = '#c8c8c8';
        hctx.fillRect(cx + 1, cy + 1, cw - 2, ch - 2);
      }
    }
  };

  // Top & Bottom Dual-Channel Memory / PCIe / Fabric I/O PHY Rings
  drawSiliconBlock(54, 48, S - 108, 72, 'phy');
  drawSiliconBlock(54, S - 120, S - 108, 72, 'phy');

  // Top Row: 1x Large Prime Core (Left) + 2x Performance Cores (Center & Right)
  drawSiliconBlock(54, 138, 336, 260, 'prime');
  drawSiliconBlock(406, 138, 272, 260, 'pcore');
  drawSiliconBlock(694, 138, 276, 260, 'pcore');

  // Center Coherent Ring Interconnect + 16MB Shared L3 SRAM Cache Macros
  drawSiliconBlock(54, 416, 444, 188, 'sram');
  drawSiliconBlock(516, 416, 454, 188, 'sram');

  // Bottom Row: 3x Performance Cores + Dual Efficiency Core Cluster
  drawSiliconBlock(54, 622, 258, 262, 'pcore');
  drawSiliconBlock(328, 622, 258, 262, 'pcore');
  drawSiliconBlock(602, 622, 210, 262, 'pcore');
  drawSiliconBlock(826, 622, 144, 125, 'ecore');
  drawSiliconBlock(826, 759, 144, 125, 'ecore');

  const map = new CanvasTexture(albedoC);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const iridescenceThicknessMap = new CanvasTexture(iridC);
  iridescenceThicknessMap.anisotropy = maxAnisotropy;

  const emissiveMap = new CanvasTexture(emissiveC);
  emissiveMap.colorSpace = SRGBColorSpace;
  emissiveMap.anisotropy = maxAnisotropy;

  const normalMap = heightCanvasToNormal(heightC, 1.45, maxAnisotropy);

  return { map, normalMap, iridescenceThicknessMap, emissiveMap };
}

function createRoundedRectShape(w, d, r) {
  const s = new Shape();
  const hw = w / 2;
  const hd = d / 2;
  const rad = Math.min(r, hw, hd);
  s.moveTo(-hw + rad, -hd);
  s.lineTo(hw - rad, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  s.lineTo(hw, hd - rad);
  s.quadraticCurveTo(hw, hd, hw - rad, hd);
  s.lineTo(-hw + rad, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  s.lineTo(-hw, -hd + rad);
  s.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return s;
}

function createFrameRectShape(outerW, outerD, innerW, innerD, outerR, innerR) {
  const outer = createRoundedRectShape(outerW, outerD, outerR);
  const hole = createRoundedRectShape(innerW, innerD, innerR);
  outer.holes.push(hole);
  return outer;
}

/**
 * 270-degree L-shaped polygon in (x, y = -z) shape coordinates so that after rotation.x = -Math.PI/2,
 * world X = shape.x and world Z = -shape.y:
 * Cuts away the (+X > cutX, +Z > cutZ) front-right quadrant cleanly!
 */
function createQuarterCutawaySquareShape(halfSpan, cutX, cutZ) {
  const H = halfSpan;
  const cx = cutX;
  const cy = -cutZ;
  const s = new Shape();
  s.moveTo(-H, -H); // world (-H, +H) front-left
  s.lineTo(cx, -H); // world (cutX, +H) front cutaway edge
  s.lineTo(cx, cy); // world (cutX, cutZ) 90-degree inner cutaway apex!
  s.lineTo(H, cy); // world (+H, cutZ) right cutaway edge
  s.lineTo(H, H); // world (+H, -H) rear-right
  s.lineTo(-H, H); // world (-H, -H) rear-left
  s.closePath();
  return s;
}

/**
 * Builds the 270-degree L-shaped outer copper rim around the inner micro-fin pocket [-P, +P],
 * leaving the two cutaway faces open so all skived copper micro-fins are exposed in cross-section!
 */
function createCutawayRimShape(outerHalf, pocketHalf, cutX, cutZ) {
  const H = outerHalf;
  const P = pocketHalf;
  const cx = cutX;
  const cy = -cutZ;
  const s = new Shape();
  s.moveTo(-H, -H); // world (-H, +H)
  s.lineTo(cx, -H); // world (cutX, +H)
  s.lineTo(cx, -P); // step inward at front cutaway wall to pocket (-P -> world +P)
  s.lineTo(-P, -P); // world (-P, +P) inner front-left pocket corner
  s.lineTo(-P, P); // world (-P, -P) inner rear-left pocket corner
  s.lineTo(P, P); // world (+P, -P) inner rear-right pocket corner
  s.lineTo(P, cy); // world (+P, cutZ) right cutaway wall inner edge
  s.lineTo(H, cy); // step outward to world (+H, cutZ)
  s.lineTo(H, H); // world (+H, -H)
  s.lineTo(-H, H); // world (-H, -H)
  s.closePath();
  return s;
}

function createHelixCurve(radius, height, turns, pointsCount = 130) {
  const pts = [];
  for (let i = 0; i <= pointsCount; i++) {
    const t = i / pointsCount;
    const angle = t * turns * Math.PI * 2;
    pts.push(new Vector3(Math.cos(angle) * radius, t * height, Math.sin(angle) * radius));
  }
  return new CatmullRomCurve3(pts);
}

/**
 * Builds the Photorealistic Open-Frame Cutaway Copper-Coldplate CPU Validation Fixture (Concept 3).
 * Returns the exact same assembly interface as buildMainboardAssembly ({ group, siliconDieMat, focalPoint, setThermalLoad, dispose }).
 */
export function buildCpuValidationAssembly({ tierConfig, geometryBoost = false, maxAnisotropy = 16 }) {
  const root = new Group();
  const disposables = [];
  const trackGeo = (g) => {
    disposables.push(g);
    return g;
  };
  const trackMat = (m) => {
    disposables.push(m);
    return m;
  };
  const dummy = new Object3D();

  const segMult = geometryBoost ? Math.min(2.2, tierConfig.geoSubdiv * 1.32) : tierConfig.geoSubdiv;
  const bevelSegs = Math.max(2, Math.round(3 * segMult));
  const pinSegW = Math.max(10, Math.round(26 * segMult));
  const pinSegH = Math.max(8, Math.round(18 * segMult));
  const finCount = Math.max(24, Math.min(54, Math.round(tierConfig.finCount * (geometryBoost ? 1.15 : 0.82))));

  const brushedMaps = createBrushedMetalTextures(maxAnisotropy);
  disposables.push(brushedMaps.normalMap, brushedMaps.roughnessMap);

  const copperMaps = createMachinedCopperTextures(maxAnisotropy);
  disposables.push(copperMaps.map, copperMaps.normalMap, copperMaps.roughnessMap);

  const deckMaps = createCalibrationDeckTextures(maxAnisotropy);
  disposables.push(deckMaps.map);

  const subMaps = createFcBgaSubstrateTextures(maxAnisotropy);
  disposables.push(subMaps.map, subMaps.normalMap);

  const dieMaps = createCpuDieLithographyTextures(maxAnisotropy);
  disposables.push(dieMaps.map, dieMaps.normalMap, dieMaps.iridescenceThicknessMap, dieMaps.emissiveMap);

  // Physical PBR Materials
  const opticalDeckMat = trackMat(
    new MeshStandardMaterial({
      map: deckMaps.map,
      transparent: true,
      depthWrite: false,
      roughness: 0.25,
      metalness: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  const cncBlackAnodizedMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0x16191f),
      metalness: 0.88,
      roughness: 0.31,
      normalMap: brushedMaps.normalMap,
      normalScale: { x: 0.22, y: 0.22 },
      clearcoat: 0.08,
      clearcoatRoughness: 0.4,
      envMapIntensity: 1.22,
    })
  );

  const goldBrassMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xe6bd6c),
      metalness: 0.98,
      roughness: 0.19,
      normalMap: brushedMaps.normalMap,
      normalScale: { x: 0.18, y: 0.18 },
      envMapIntensity: 1.45,
    })
  );

  const goldContactPinMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xf5cf7e),
      metalness: 1.0,
      roughness: 0.12,
      envMapIntensity: 1.55,
    })
  );

  const stainlessMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xdbe1ea),
      metalness: 0.97,
      roughness: 0.17,
      normalMap: brushedMaps.normalMap,
      envMapIntensity: 1.42,
    })
  );

  const brushedNickelMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xcdd3dc),
      metalness: 0.96,
      roughness: 0.2,
      normalMap: brushedMaps.normalMap,
      roughnessMap: brushedMaps.roughnessMap,
      clearcoat: 0.14,
      envMapIntensity: 1.38,
    })
  );

  const rawCopperMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xf2a785),
      map: copperMaps.map,
      metalness: 0.9,
      roughness: 0.24,
      normalMap: copperMaps.normalMap,
      normalScale: { x: 0.28, y: 0.28 },
      roughnessMap: copperMaps.roughnessMap,
      clearcoat: 0.14,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.65,
    })
  );

  const machinedCutawayCopperMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xf4a57e),
      map: copperMaps.map,
      metalness: 0.86,
      roughness: 0.21,
      normalMap: copperMaps.normalMap,
      normalScale: { x: 0.12, y: 0.12 },
      clearcoat: 0.18,
      clearcoatRoughness: 0.2,
      envMapIntensity: 1.78,
    })
  );

  const sinteredHeatpipeMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xe7936c),
      map: copperMaps.map,
      metalness: 0.91,
      roughness: 0.26,
      normalMap: copperMaps.normalMap,
      normalScale: { x: 0.22, y: 0.22 },
      envMapIntensity: 1.52,
    })
  );

  const sinteredWickCopperMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0xbc6139),
      metalness: 0.68,
      roughness: 0.66,
    })
  );

  const abfSubstrateMat = trackMat(
    new MeshPhysicalMaterial({
      map: subMaps.map,
      normalMap: subMaps.normalMap,
      roughness: 0.36,
      metalness: 0.15,
      clearcoat: 0.26,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.15,
    })
  );

  const underfillEpoxyMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0x07080b),
      metalness: 0.04,
      roughness: 0.11,
      clearcoat: 0.95,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.25,
    })
  );

  const siliconDieMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0x6c7684),
      map: dieMaps.map,
      normalMap: dieMaps.normalMap,
      normalScale: { x: 0.34, y: 0.34 },
      metalness: 0.88,
      roughness: 0.055,
      iridescence: 0.46,
      iridescenceIOR: 1.48,
      iridescenceThicknessMinimum: 150,
      iridescenceThicknessMaximum: 480,
      iridescenceThicknessMap: dieMaps.iridescenceThicknessMap,
      emissive: new Color(0xff7a2f),
      emissiveMap: dieMaps.emissiveMap,
      emissiveIntensity: 0.03,
      clearcoat: 0.92,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.65,
    })
  );

  const mlccCeramicMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0x7c593e),
      roughness: 0.38,
      metalness: 0.08,
    })
  );

  const kaptonAmberMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(0xc7892b),
      metalness: 0.18,
      roughness: 0.34,
      clearcoat: 0.45,
      clearcoatRoughness: 0.22,
      envMapIntensity: 1.15,
    })
  );

  const braidedSleeveMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(0xbec6d2),
      metalness: 0.88,
      roughness: 0.36,
      normalMap: brushedMaps.normalMap,
    })
  );

  // ==========================================================================
  // 1. TRANSPARENT LASER-ETCHED RETICLE ON INFINITE BLACK PLEXIGLASS & 4 FEET
  // ==========================================================================
  const { deck, feet, frame, spider, lgaGrid, pkg, coldplate } = CPU_FIXTURE_SPEC;

  const deckMesh = new Mesh(trackGeo(new PlaneGeometry(deck.w, deck.d)), opticalDeckMat);
  deckMesh.rotation.x = -Math.PI / 2;
  deckMesh.position.y = -0.217;
  root.add(deckMesh);

  for (const [fx, fz] of feet.positions) {
    const footH = feet.y1 - feet.y0;
    const foot = new Mesh(trackGeo(new CylinderGeometry(feet.radius, feet.radius * 1.08, footH, 28)), cncBlackAnodizedMat);
    foot.position.set(fx, feet.y0 + footH / 2, fz);
    foot.castShadow = true;
    foot.receiveShadow = true;
    root.add(foot);

    const brassCollar = new Mesh(trackGeo(new CylinderGeometry(feet.radius * 1.05, feet.radius * 1.05, 0.045, 28)), goldBrassMat);
    brassCollar.position.set(fx, feet.y1 - 0.025, fz);
    root.add(brassCollar);
  }

  // ==========================================================================
  // 2. MATTE-BLACK CNC ANODIZED ALUMINUM SOCKET RETENTION FRAME
  // ==========================================================================
  const wallDepth = frame.y1 - frame.y0 - 0.03;
  const frameWallsGeo = trackGeo(
    new ExtrudeGeometry(createFrameRectShape(frame.outerW, frame.outerD, frame.innerW, frame.innerD, 0.36, 0.2), {
      depth: wallDepth,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: bevelSegs,
    })
  );
  const frameWalls = new Mesh(frameWallsGeo, cncBlackAnodizedMat);
  frameWalls.rotation.x = -Math.PI / 2;
  frameWalls.position.y = frame.y0 + 0.015;
  frameWalls.castShadow = true;
  frameWalls.receiveShadow = true;
  root.add(frameWalls);

  const floorH = frame.pocketFloorY - frame.y0;
  const pocketFloor = new Mesh(trackGeo(new BoxGeometry(frame.innerW + 0.08, floorH, frame.innerD + 0.08)), cncBlackAnodizedMat);
  pocketFloor.position.y = frame.y0 + floorH / 2;
  pocketFloor.receiveShadow = true;
  root.add(pocketFloor);

  // 4 Pressed Gold-Brass Corner Inserts + Hex Socket Screws
  for (const [bx, bz] of feet.positions) {
    const bushing = new Mesh(trackGeo(new CylinderGeometry(0.21, 0.21, 0.024, 28)), goldBrassMat);
    bushing.position.set(bx, frame.y1 + 0.012, bz);
    bushing.castShadow = true;
    root.add(bushing);

    const bore = new Mesh(trackGeo(new CylinderGeometry(0.1, 0.1, 0.03, 6)), cncBlackAnodizedMat);
    bore.position.set(bx, frame.y1 + 0.015, bz);
    root.add(bore);
  }

  // Side alignment counterbore accents on frame walls
  for (const [hx, hz] of [
    [-0.95, 2.24],
    [0.95, 2.24],
    [-0.95, -2.24],
    [0.95, -2.24],
    [-2.24, -0.95],
    [-2.24, 0.95],
    [2.24, -0.95],
    [2.24, 0.95],
  ]) {
    const hole = new Mesh(trackGeo(new CylinderGeometry(0.085, 0.085, 0.02, 18)), underfillEpoxyMat);
    hole.position.set(hx, frame.y1 + 0.005, hz);
    root.add(hole);
  }

  // ==========================================================================
  // 3. GOLD-PLATED BRASS SPIDER LOAD CARRIER & INSTANCED 3D LGA POGO-PIN MATRIX
  // ==========================================================================
  const spiderH = spider.y1 - spider.y0;
  const spiderHub = new Mesh(
    trackGeo(new RoundedBoxGeometry(spider.hubW, spiderH, spider.hubD, bevelSegs, 0.04)),
    goldBrassMat
  );
  spiderHub.position.y = spider.y0 + spiderH / 2;
  spiderHub.castShadow = true;
  spiderHub.receiveShadow = true;
  root.add(spiderHub);

  // Diagonal spider arms connecting central LGA housing to the 4 spring bosses
  for (const [px, pz] of spider.postCoords) {
    const armLen = Math.hypot(px, pz);
    const arm = new Mesh(trackGeo(new BoxGeometry(0.38, spiderH * 0.92, armLen)), goldBrassMat);
    arm.position.set(px * 0.5, spider.y0 + spiderH * 0.46, pz * 0.5);
    arm.rotation.y = Math.atan2(px, pz);
    arm.castShadow = true;
    arm.receiveShadow = true;
    root.add(arm);

    const boss = new Mesh(trackGeo(new CylinderGeometry(spider.bossRadius, spider.bossRadius * 1.04, spiderH, 28)), goldBrassMat);
    boss.position.set(px, spider.y0 + spiderH / 2, pz);
    boss.castShadow = true;
    boss.receiveShadow = true;
    root.add(boss);
  }

  // Instanced 3D Gold LGA Pogo-Pin Matrix under CPU Interposer
  const pinGridN = Math.max(14, tierConfig.bgaGridSoc);
  const pinTotal = pinGridN * pinGridN;
  const pinPitch = lgaGrid.span / (pinGridN - 1);
  const pinR = Math.min(lgaGrid.maxPinR, pinPitch * 0.34);

  const pinGeo = trackGeo(new SphereGeometry(1.0, pinSegW, pinSegH));
  const pinInst = new InstancedMesh(pinGeo, goldContactPinMat, pinTotal);
  pinInst.castShadow = tierConfig.bgaShadows;
  pinInst.receiveShadow = true;

  let pIdx = 0;
  for (let r = 0; r < pinGridN; r++) {
    const pz = -lgaGrid.span / 2 + r * pinPitch;
    for (let c = 0; c < pinGridN; c++) {
      const px = -lgaGrid.span / 2 + c * pinPitch;
      dummy.position.set(px, lgaGrid.yCenter, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(pinR, 0.031, pinR);
      dummy.updateMatrix();
      pinInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  pinInst.instanceMatrix.needsUpdate = true;
  root.add(pinInst);

  // ==========================================================================
  // 4. DELIDDED OCTA-CORE PROCESSOR PACKAGE (ABF SUBSTRATE, DIE & 01005 MLCCs)
  // ==========================================================================
  const subH = pkg.subY1 - pkg.subY0;
  const subMesh = new Mesh(trackGeo(new RoundedBoxGeometry(pkg.subW, subH, pkg.subD, bevelSegs, 0.03)), abfSubstrateMat);
  subMesh.position.y = pkg.subY0 + subH / 2;
  subMesh.castShadow = true;
  subMesh.receiveShadow = true;
  root.add(subMesh);

  // Brushed Nickel Perimeter Stiffener Ring
  const stiffH = pkg.stiffY1 - pkg.subY1;
  const stiffGeo = trackGeo(
    new ExtrudeGeometry(createFrameRectShape(pkg.stiffOuter, pkg.stiffOuter, pkg.stiffInner, pkg.stiffInner, 0.08, 0.06), {
      depth: stiffH,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.005,
      bevelSegments: 2,
    })
  );
  const stiffMesh = new Mesh(stiffGeo, brushedNickelMat);
  stiffMesh.rotation.x = -Math.PI / 2;
  stiffMesh.position.y = pkg.subY1;
  stiffMesh.castShadow = true;
  stiffMesh.receiveShadow = true;
  root.add(stiffMesh);

  // Glossy Black Capillary Underfill Fillet around Bare Die
  const ufH = pkg.underfillY1 - pkg.subY1;
  const ufMesh = new Mesh(
    trackGeo(new RoundedBoxGeometry(pkg.underfillW, ufH, pkg.underfillD, bevelSegs, 0.016)),
    underfillEpoxyMat
  );
  ufMesh.position.y = pkg.subY1 + ufH / 2;
  ufMesh.receiveShadow = true;
  root.add(ufMesh);

  // Bare Monocrystalline <100> Octa-Core Silicon Die
  const dieH = pkg.dieY1 - pkg.dieY0;
  const dieMesh = new Mesh(trackGeo(new BoxGeometry(pkg.dieW, dieH, pkg.dieD)), siliconDieMat);
  dieMesh.position.y = pkg.dieY0 + dieH / 2;
  dieMesh.castShadow = true;
  dieMesh.receiveShadow = true;
  root.add(dieMesh);

  // Instanced DRC-Verified 01005 Perimeter Decoupling MLCC Capacitors
  const mlccs = generateCpuSubstrateMlccs(tierConfig.smdRows >= 2 ? 2 : 1);
  if (mlccs.length > 0) {
    const bodyGeo = trackGeo(new BoxGeometry(0.62, 1.0, 1.0));
    const capGeo = trackGeo(new BoxGeometry(0.21, 1.02, 1.02));
    const bodyInst = new InstancedMesh(bodyGeo, mlccCeramicMat, mlccs.length);
    const capInst = new InstancedMesh(capGeo, stainlessMat, mlccs.length * 2);
    bodyInst.castShadow = true;
    capInst.castShadow = true;

    mlccs.forEach((m, idx) => {
      const cy = m.y + m.hgt / 2;
      dummy.position.set(m.x, cy, m.z);
      dummy.rotation.set(0, m.rotY, 0);
      dummy.scale.set(m.len, m.hgt, m.wid);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(idx, dummy.matrix);

      const dx = Math.cos(m.rotY) * (m.len * 0.39);
      const dz = -Math.sin(m.rotY) * (m.len * 0.39);
      [-1, 1].forEach((dir, sIdx) => {
        dummy.position.set(m.x + dir * dx, cy, m.z + dir * dz);
        dummy.rotation.set(0, m.rotY, 0);
        dummy.scale.set(m.len, m.hgt, m.wid);
        dummy.updateMatrix();
        capInst.setMatrixAt(idx * 2 + sIdx, dummy.matrix);
      });
    });
    bodyInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    root.add(bodyInst, capInst);
  }

  // ==========================================================================
  // 5. 3 ACTIVE HELICAL COMPRESSION SPRINGS + 1 UNBOLTED CUTAWAY SOCKET BOSS
  // ==========================================================================
  const springTubeRadial = Math.max(8, Math.round(12 * segMult));
  const springTubularSegs = Math.max(90, Math.round(140 * segMult));

  for (const [px, pz, supportsColdplate] of spider.postCoords) {
    if (!supportsColdplate) {
      const insertCollar = new Mesh(trackGeo(new CylinderGeometry(0.165, 0.175, 0.028, 26)), brushedNickelMat);
      insertCollar.position.set(px, spider.y1 + 0.014, pz);
      insertCollar.castShadow = true;
      root.add(insertCollar);

      const threadedBore = new Mesh(trackGeo(new CylinderGeometry(0.078, 0.078, 0.036, 20)), underfillEpoxyMat);
      threadedBore.position.set(px, spider.y1 + 0.016, pz);
      root.add(threadedBore);
      continue;
    }

    const shaftTopY = coldplate.rimY1 + 0.062;
    const shaftH = shaftTopY - spider.y1;
    const shaft = new Mesh(trackGeo(new CylinderGeometry(0.072, 0.072, shaftH, 22)), stainlessMat);
    shaft.position.set(px, spider.y1 + shaftH / 2, pz);
    shaft.castShadow = true;
    root.add(shaft);

    // Machined stainless M3 preload washer seated on top of the copper coldplate corner
    const topWasher = new Mesh(trackGeo(new CylinderGeometry(0.215, 0.225, 0.022, 28)), brushedNickelMat);
    topWasher.position.set(px, coldplate.rimY1 + 0.011, pz);
    topWasher.castShadow = true;
    topWasher.receiveShadow = true;
    root.add(topWasher);

    // Torx flanged screw cap
    const head = new Mesh(trackGeo(new CylinderGeometry(0.145, 0.145, 0.068, 26)), stainlessMat);
    head.position.set(px, shaftTopY + 0.024, pz);
    head.castShadow = true;
    root.add(head);

    const torxSocket = new Mesh(trackGeo(new CylinderGeometry(0.065, 0.065, 0.022, 6)), cncBlackAnodizedMat);
    torxSocket.position.set(px, shaftTopY + 0.052, pz);
    root.add(torxSocket);

    // Helical stainless compression spring
    const springY0 = spider.y1 + 0.022;
    const springY1 = coldplate.baseY0 - 0.022;
    const springH = springY1 - springY0;
    const springCurve = createHelixCurve(0.155, springH, 5.5, springTubularSegs);
    const springGeo = trackGeo(new TubeGeometry(springCurve, springTubularSegs, 0.027, springTubeRadial, false));
    const springMesh = new Mesh(springGeo, stainlessMat);
    springMesh.position.set(px, springY0, pz);
    springMesh.castShadow = true;
    springMesh.receiveShadow = true;
    root.add(springMesh);
  }

  // ==========================================================================
  // 6. SUSPENDED 270° QUARTER-CUTAWAY C11000 COPPER MICRO-FIN COLDPLATE & HEATPIPE
  // ==========================================================================
  // 6a. Lapped Downward Copper Die-Contact Pedestal (270° L-cutaway)
  const pedDepth = coldplate.baseY0 - coldplate.pedestalY0;
  const pedGeo = trackGeo(
    new ExtrudeGeometry(createQuarterCutawaySquareShape(coldplate.pedestalHalf, coldplate.cutX, coldplate.cutZ), {
      depth: pedDepth,
      bevelEnabled: false,
    })
  );
  const pedMesh = new Mesh(pedGeo, machinedCutawayCopperMat);
  pedMesh.rotation.x = -Math.PI / 2;
  pedMesh.position.y = coldplate.pedestalY0;
  pedMesh.castShadow = true;
  pedMesh.receiveShadow = true;
  root.add(pedMesh);

  // 6b. Solid Copper Coldplate Base Floor (270° L-cutaway)
  const baseDepth = coldplate.baseY1 - coldplate.baseY0;
  const baseGeo = trackGeo(
    new ExtrudeGeometry(createQuarterCutawaySquareShape(coldplate.halfSpan, coldplate.cutX, coldplate.cutZ), {
      depth: baseDepth,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    })
  );
  const baseMesh = new Mesh(baseGeo, machinedCutawayCopperMat);
  baseMesh.rotation.x = -Math.PI / 2;
  baseMesh.position.y = coldplate.baseY0;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  root.add(baseMesh);

  // 6c. Outer C-Shaped Copper Coldplate Manifold Rim (open along both 90° cutaway faces!)
  const rimDepth = coldplate.rimY1 - coldplate.baseY1;
  const rimGeo = trackGeo(
    new ExtrudeGeometry(createCutawayRimShape(coldplate.halfSpan, coldplate.pocketHalf, coldplate.cutX, coldplate.cutZ), {
      depth: rimDepth,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    })
  );
  const rimMesh = new Mesh(rimGeo, rawCopperMat);
  rimMesh.rotation.x = -Math.PI / 2;
  rimMesh.position.y = coldplate.baseY1;
  rimMesh.castShadow = true;
  rimMesh.receiveShadow = true;
  root.add(rimMesh);

  // 6d. Instanced 3D Skived C11000 Copper Micro-Channel Fins (exposed cleanly in 90° L-cutaway!)
  const finPocketMin = -coldplate.pocketHalf + 0.025;
  const finPocketMax = coldplate.pocketHalf - 0.025;
  const finSpanZ = finPocketMax - finPocketMin;
  const finH = coldplate.finY1 - coldplate.finY0;
  const finThick = Math.min(0.021, (finSpanZ / finCount) * 0.5);

  const unitFinGeo = trackGeo(new BoxGeometry(1.0, 1.0, 1.0));
  const finInst = new InstancedMesh(unitFinGeo, machinedCutawayCopperMat, finCount);
  finInst.castShadow = true;
  finInst.receiveShadow = true;

  for (let i = 0; i < finCount; i++) {
    const fz = finPocketMin + (i / Math.max(1, finCount - 1)) * finSpanZ;
    const xMin = finPocketMin;
    const xMax = fz > coldplate.cutZ ? coldplate.cutX : finPocketMax;
    const fLen = xMax - xMin;
    const fx = (xMin + xMax) * 0.5;

    dummy.position.set(fx, coldplate.finY0 + finH * 0.5, fz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(fLen, finH, finThick);
    dummy.updateMatrix();
    finInst.setMatrixAt(i, dummy.matrix);
  }
  finInst.instanceMatrix.needsUpdate = true;
  root.add(finInst);

  // 6e. Flattened Sintered C11000 Copper Heatpipe with Sectioned Vapour-Chamber Cross-Section & Brazed Crimp Tail
  const hpPoints = CPU_FIXTURE_SPEC.coldplate.heatpipePoints.map(([x, y, z]) => new Vector3(x, y, z));
  const hpCurve = new CatmullRomCurve3(hpPoints);
  const hpFlatY = 0.34;
  const hpBaseY = hpPoints[0].y;
  const hpOffsetY = hpBaseY * (1 - hpFlatY);

  const hpGeo = trackGeo(new TubeGeometry(hpCurve, 56, 0.17, 24, false));
  hpGeo.scale(1, hpFlatY, 1);
  const hpMesh = new Mesh(hpGeo, sinteredHeatpipeMat);
  hpMesh.position.y = hpOffsetY;
  hpMesh.castShadow = true;
  hpMesh.receiveShadow = true;
  root.add(hpMesh);

  // Tin-silver solder saddle bonding the heatpipe along the rear (-Z) copper manifold rim
  const saddleMesh = new Mesh(trackGeo(new RoundedBoxGeometry(0.38, 0.024, 0.76, 2, 0.008)), brushedNickelMat);
  saddleMesh.position.set(0.02, coldplate.rimY1 + 0.011, -1.36);
  saddleMesh.rotation.y = -0.09;
  saddleMesh.receiveShadow = true;
  root.add(saddleMesh);

  // Front Cutaway Sectioned Vapour-Chamber Cross-Section (Bright Machined Copper Shell + Sintered Wick + Hollow Vapour Core!)
  const startPt = hpPoints[0];
  const startWorldY = startPt.y * hpFlatY + hpOffsetY;
  const startTan = hpCurve.getTangent(0);
  const cutYaw = Math.atan2(startTan.x, startTan.z);

  const cutShell = new Mesh(trackGeo(new CylinderGeometry(0.172, 0.172, 0.014, 26)), machinedCutawayCopperMat);
  cutShell.rotation.order = 'YXZ';
  cutShell.rotation.set(Math.PI / 2, cutYaw, 0);
  cutShell.scale.set(1, 1, hpFlatY);
  cutShell.position.set(startPt.x, startWorldY, startPt.z);
  root.add(cutShell);

  const cutWick = new Mesh(trackGeo(new CylinderGeometry(0.138, 0.138, 0.018, 24)), sinteredWickCopperMat);
  cutWick.rotation.order = 'YXZ';
  cutWick.rotation.set(Math.PI / 2, cutYaw, 0);
  cutWick.scale.set(1, 1, hpFlatY);
  cutWick.position.set(startPt.x, startWorldY, startPt.z);
  root.add(cutWick);

  const cutCore = new Mesh(trackGeo(new CylinderGeometry(0.098, 0.098, 0.022, 22)), underfillEpoxyMat);
  cutCore.rotation.order = 'YXZ';
  cutCore.rotation.set(Math.PI / 2, cutYaw, 0);
  cutCore.scale.set(1, 1, hpFlatY * 0.88);
  cutCore.position.set(startPt.x, startWorldY, startPt.z);
  root.add(cutCore);

  // Rear Factory Vacuum-Pinched & Brazed Copper Crimp Tip (framed cleanly inside 390px portrait screens!)
  const endPt = hpPoints[hpPoints.length - 1];
  const endWorldY = endPt.y * hpFlatY + hpOffsetY;
  const endTan = hpCurve.getTangent(1);
  const endYaw = Math.atan2(endTan.x, endTan.z);

  const crimpCone = new Mesh(trackGeo(new CylinderGeometry(0.038, 0.168, 0.2, 24)), sinteredHeatpipeMat);
  crimpCone.rotation.order = 'YXZ';
  crimpCone.rotation.set(-Math.PI / 2, endYaw, 0);
  crimpCone.scale.set(1, 1, hpFlatY);
  crimpCone.position.set(endPt.x + endTan.x * 0.09, endWorldY, endPt.z + endTan.z * 0.09);
  crimpCone.castShadow = true;
  root.add(crimpCone);

  const brazeNib = new Mesh(trackGeo(new BoxGeometry(0.088, 0.022, 0.085)), rawCopperMat);
  brazeNib.rotation.y = endYaw;
  brazeNib.position.set(endPt.x + endTan.x * 0.2, endWorldY, endPt.z + endTan.z * 0.2);
  root.add(brazeNib);

  // ==========================================================================
  // 7. 4 BRAIDED K-TYPE THERMOCOUPLE LEADS, KELVIN PADS & DECK BULKHEAD BLOCKS
  // ==========================================================================
  for (const tc of CPU_FIXTURE_SPEC.thermocouples) {
    const [px, py, pz] = tc.pad;
    const padTab = new Mesh(trackGeo(new BoxGeometry(0.11, 0.018, 0.085)), goldContactPinMat);
    padTab.position.set(px, py, pz);
    padTab.castShadow = true;
    root.add(padTab);

    const pts = tc.points.map(([x, y, z]) => new Vector3(x, y, z));
    const sleeveCurve = new CatmullRomCurve3(pts.slice(0, 3));
    const sleeveMesh = new Mesh(trackGeo(new TubeGeometry(sleeveCurve, 34, 0.026, 12, false)), braidedSleeveMat);
    sleeveMesh.castShadow = true;
    root.add(sleeveMesh);

    const leadCurve = new CatmullRomCurve3(pts.slice(2));
    const leadMesh = new Mesh(trackGeo(new TubeGeometry(leadCurve, 44, 0.031, 12, false)), kaptonAmberMat);
    leadMesh.castShadow = true;
    root.add(leadMesh);

    // CNC Black-Anodized + Gold-Pin Deck Bulkhead Micro-Connector Block anchoring the thermocouple end flush on y = -0.22!
    const endLead = pts[pts.length - 1];
    const prevLead = pts[pts.length - 2];
    const blockYaw = Math.atan2(endLead.x - prevLead.x, endLead.z - prevLead.z);

    const bulkheadBody = new Mesh(
      trackGeo(new RoundedBoxGeometry(0.2, 0.13, 0.26, 2, 0.02)),
      cncBlackAnodizedMat
    );
    bulkheadBody.position.set(endLead.x, CPU_FIXTURE_SPEC.plexiY + 0.065, endLead.z);
    bulkheadBody.rotation.y = blockYaw;
    bulkheadBody.castShadow = true;
    bulkheadBody.receiveShadow = true;
    root.add(bulkheadBody);

    const ferruleCollar = new Mesh(trackGeo(new CylinderGeometry(0.048, 0.048, 0.055, 16)), goldBrassMat);
    ferruleCollar.rotation.order = 'YXZ';
    ferruleCollar.rotation.set(Math.PI / 2, blockYaw, 0);
    ferruleCollar.position.set(
      endLead.x - Math.sin(blockYaw) * 0.11,
      endLead.y + 0.008,
      endLead.z - Math.cos(blockYaw) * 0.11
    );
    root.add(ferruleCollar);

    const topScrew = new Mesh(trackGeo(new CylinderGeometry(0.034, 0.034, 0.016, 14)), goldContactPinMat);
    topScrew.position.set(endLead.x, CPU_FIXTURE_SPEC.plexiY + 0.135, endLead.z);
    root.add(topScrew);
  }

  return {
    group: root,
    siliconDieMat,
    focalPoint: new Vector3(0, pkg.dieY1, 0),
    setThermalLoad(normLoad = 0) {
      const clamped = Math.max(0, Math.min(1, Number(normLoad) || 0));
      siliconDieMat.emissiveIntensity = 0.03 + clamped * 0.14;
    },
    dispose() {
      for (const item of disposables) {
        if (item && typeof item.dispose === 'function') item.dispose();
      }
    },
  };
}
