import {
  AmbientLight,
  CanvasTexture,
  Color,
  DoubleSide,
  FogExp2,
  Mesh,
  MeshBasicMaterial,
  NoToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  SRGBColorSpace,
  Scene,
  SpotLight,
  Vector3,
  WebGLRenderer,
} from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { buildMainboardAssembly } from './hardware.js';
import { buildCpuValidationAssembly } from './cpu_hardware.js';
import { cleanGpuName } from './environment.js';
import { PostFXPipeline } from './postfx.js';

export const WORKLOADS = {
  silicon: {
    id: 'silicon',
    name: 'Geometry Stress',
    shortName: 'GEOMETRY STRESS',
    desc: 'Multi-million-triangle BGA ball grids, chamfered SMDs, skived copper fins & shadow passes.',
  },
  shader: {
    id: 'shader',
    name: 'ALU / Raymarch',
    shortName: 'ALU / RAYMARCH',
    desc: 'Multi-ray screen-space raymarched GI/SSR, up to 56-tap horizon GTAO & macro bokeh DoF.',
  },
  combined: {
    id: 'combined',
    name: 'Extreme Combined',
    shortName: 'EXTREME COMBINED',
    desc: 'Full photorealistic PBR + multi-million-triangle hardware + planar reflection + SSR + GTAO.',
  },
  soak: {
    id: 'soak',
    name: 'Thermal Soak',
    shortName: 'THERMAL SOAK',
    desc: 'Sustained full GPU load that tracks how far FPS falls as the chip heats up.',
  },
};

export const LOAD_TIERS = {
  lite: {
    id: 'lite',
    label: 'Lite',
    geoSubdiv: 0.45,
    bgaGridSoc: 16,
    bgaGridDram: 8,
    bgaShadows: false,
    finCount: 44,
    smdRows: 1,
    shadowSize: 1024,
    reflSize: 512,
    maxDpr: 1.0,
    aoSamples: 10,
    ssrSteps: 0,
    ssrRays: 1,
    dofSamples: 0,
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    geoSubdiv: 0.85,
    bgaGridSoc: 28,
    bgaGridDram: 13,
    bgaShadows: false,
    finCount: 64,
    smdRows: 2,
    shadowSize: 2048,
    reflSize: 1024,
    maxDpr: 1.5,
    aoSamples: 18,
    ssrSteps: 18,
    ssrRays: 1,
    dofSamples: 12,
  },
  heavy: {
    id: 'heavy',
    label: 'Heavy',
    geoSubdiv: 1.32,
    bgaGridSoc: 38,
    bgaGridDram: 17,
    bgaShadows: true,
    finCount: 84,
    smdRows: 3,
    shadowSize: 2048,
    reflSize: 1024,
    maxDpr: 2.25,
    aoSamples: 30,
    ssrSteps: 38,
    ssrRays: 2,
    dofSamples: 18,
  },
  extreme: {
    id: 'extreme',
    label: 'Extreme',
    geoSubdiv: 1.75,
    bgaGridSoc: 48,
    bgaGridDram: 20,
    bgaShadows: true,
    finCount: 108,
    smdRows: 4,
    shadowSize: 4096,
    reflSize: 2048,
    maxDpr: 3.0,
    aoSamples: 46,
    ssrSteps: 74,
    ssrRays: 3,
    dofSamples: 28,
  },
};

/**
 * Fixed 16:9 render sizes, so devices with different screens draw the same number of pixels, plus Native mode
 */
export const RESOLUTION_MODES = {
  '720p': {
    id: '720p',
    label: '720p',
    shortTag: '720p',
    fullLabel: '720p Locked (1280×720 · 16:9)',
    width: 1280,
    height: 720,
    locked: true,
  },
  '1080p': {
    id: '1080p',
    label: '1080p',
    shortTag: '1080p',
    fullLabel: '1080p Locked (1920×1080 · 16:9)',
    width: 1920,
    height: 1080,
    locked: true,
  },
  '1440p': {
    id: '1440p',
    label: '1440p',
    shortTag: '1440p',
    fullLabel: '1440p Locked (2560×1440 · 16:9)',
    width: 2560,
    height: 1440,
    locked: true,
  },
  '4k': {
    id: '4k',
    label: '4K',
    shortTag: '4K',
    fullLabel: '4K UHD Locked (3840×2160 · 16:9)',
    width: 3840,
    height: 2160,
    locked: true,
  },
  native: {
    id: 'native',
    label: 'Native',
    shortTag: 'Native',
    fullLabel: 'Native Viewport + Scale',
    width: 0,
    height: 0,
    locked: false,
  },
};

/**
 * 5 Radically Distinct Photographic Cinema Shots (used both for deterministic benchmark cuts & idle camera presets)
 */
export const CAMERA_SHOTS = [
  {
    id: 'c1',
    key: '1',
    shortLabel: 'C1 · 3/4 Hero',
    actTitle: 'SHOT 1/5 · 3/4 STUDIO ESTABLISHING',
    desc: '45mm hero macro view across the full 10-layer HDI mainboard and black plexiglass reflection.',
    theta0: 0.36,
    theta1: 0.50,
    phi0: 0.88,
    phi1: 0.85,
    radius0: 10.3,
    radius1: 9.4,
    lx0: -0.15,
    lx1: -0.15,
    ly0: 0.32,
    ly1: 0.32,
    lz0: 0.22,
    lz1: 0.16,
    aperture: 0.011,
  },
  {
    id: 'c2',
    key: '2',
    shortLabel: 'C2 · Plexi Graze',
    actTitle: 'SHOT 2/5 · PLEXIGLASS TABLE-LEVEL GRAZE',
    desc: 'Ultra-low horizon dolly skimming the CNC standoffs, FR-4 copper core edge, USB-C port & mirror acrylic Fresnel reflection.',
    theta0: -0.68,
    theta1: -0.44,
    phi0: 1.45,
    phi1: 1.40,
    radius0: 6.9,
    radius1: 6.35,
    lx0: -2.05,
    lx1: -0.85,
    ly0: 0.14,
    ly1: 0.16,
    lz0: 1.32,
    lz1: 0.82,
    aperture: 0.0155,
  },
  {
    id: 'c3',
    key: '3',
    shortLabel: 'C3 · Die Macro',
    actTitle: 'SHOT 3/5 · BARE SILICON DIE EXTREME MACRO',
    desc: 'Tight macro close-up on <100> silicon wafer thin-film iridescence, black underfill meniscus & 01005 capacitors.',
    theta0: 0.39,
    theta1: 0.57,
    phi0: 0.66,
    phi1: 0.60,
    radius0: 3.55,
    radius1: 2.96,
    lx0: -0.15,
    lx1: -0.15,
    ly0: 0.45,
    ly1: 0.45,
    lz0: 0.45,
    lz1: 0.45,
    aperture: 0.021,
  },
  {
    id: 'c4',
    key: '4',
    shortLabel: 'C4 · Fin Trench',
    actTitle: 'SHOT 4/5 · SKIVED COPPER FIN & R22 VRM TRENCH',
    desc: '180° reverse raking tracking shot along the C11000 raw copper heatsink fins, helical spring & 4-phase R22 chokes.',
    theta0: 2.38,
    theta1: 2.76,
    phi0: 1.14,
    phi1: 1.07,
    radius0: 4.95,
    radius1: 4.50,
    lx0: 1.55,
    lx1: 0.20,
    ly0: 0.50,
    ly1: 0.48,
    lz0: -2.55,
    lz1: -1.90,
    aperture: 0.017,
  },
  {
    id: 'c5',
    key: '5',
    shortLabel: 'C5 · Blueprint',
    actTitle: 'SHOT 5/5 · TOP-DOWN PCB LITHOGRAPHY BLUEPRINT',
    desc: 'Vertical overhead crane pass above length-matched LPDDR5X serpentine differential traces and gold ENIG ground rings.',
    theta0: 0.02,
    theta1: 0.12,
    phi0: 0.09,
    phi1: 0.13,
    radius0: 7.95,
    radius1: 8.60,
    lx0: 0.62,
    lx1: 0.05,
    ly0: 0.34,
    ly1: 0.34,
    lz0: 0.42,
    lz1: 0.36,
    aperture: 0.0055,
  },
];

/**
 * 5 Radically Distinct Photographic Cinema Shots for the Open-Frame Cutaway Copper-Coldplate CPU Fixture
 */
export const CPU_CAMERA_SHOTS = [
  {
    id: 'c1',
    key: '1',
    shortLabel: 'C1 · Cutaway Hero',
    actTitle: 'SHOT 1/5 · 270° COPPER CUTAWAY HERO',
    desc: '45mm isometric studio view directly into the 90° milled C11000 copper coldplate cutaway & bare octa-core die.',
    theta0: 0.72,
    theta1: 0.84,
    phi0: 0.88,
    phi1: 0.84,
    radius0: 8.6,
    radius1: 7.9,
    lx0: 0.0,
    lx1: 0.0,
    ly0: 0.56,
    ly1: 0.58,
    lz0: 0.06,
    lz1: 0.02,
    aperture: 0.011,
  },
  {
    id: 'c2',
    key: '2',
    shortLabel: 'C2 · Die Floorplan',
    actTitle: 'SHOT 2/5 · OCTA-CORE SILICON DIE MACRO',
    desc: 'Extreme macro into the open cutaway cavity onto Prime, Performance & Efficiency cores, L3 SRAM & Kelvin pads.',
    theta0: 0.74,
    theta1: 0.88,
    phi0: 0.74,
    phi1: 0.68,
    radius0: 3.35,
    radius1: 2.88,
    lx0: 0.02,
    lx1: 0.0,
    ly0: 0.55,
    ly1: 0.55,
    lz0: 0.02,
    lz1: 0.0,
    aperture: 0.02,
  },
  {
    id: 'c3',
    key: '3',
    shortLabel: 'C3 · Spring & LGA',
    actTitle: 'SHOT 3/5 · HELICAL SPRINGS & GOLD LGA PINS',
    desc: 'Low calibration-deck horizon skim across helical preload springs, gold spider carrier & 3D LGA pogo-pin matrix.',
    theta0: 0.42,
    theta1: 0.64,
    phi0: 1.41,
    phi1: 1.36,
    radius0: 5.85,
    radius1: 5.35,
    lx0: 0.15,
    lx1: 0.0,
    ly0: 0.36,
    ly1: 0.4,
    lz0: 0.25,
    lz1: 0.1,
    aperture: 0.015,
  },
  {
    id: 'c4',
    key: '4',
    shortLabel: 'C4 · Micro-Fins',
    actTitle: 'SHOT 4/5 · SKIVED COPPER MICRO-FINS & HEATPIPE',
    desc: 'Close cross-section inspection of the exposed C11000 skived copper micro-channel array & flattened sintered heatpipe.',
    theta0: 1.05,
    theta1: 1.28,
    phi0: 0.94,
    phi1: 0.88,
    radius0: 4.25,
    radius1: 3.85,
    lx0: -0.1,
    lx1: -0.15,
    ly0: 1.22,
    ly1: 1.28,
    lz0: -0.1,
    lz1: -0.25,
    aperture: 0.017,
  },
  {
    id: 'c5',
    key: '5',
    shortLabel: 'C5 · Calibration',
    actTitle: 'SHOT 5/5 · OPTICAL CALIBRATION BLUEPRINT',
    desc: 'Overhead metrology view framing the laser-etched Vernier reticle, 4 K-type thermocouples & 270° copper manifold.',
    theta0: 0.76,
    theta1: 0.84,
    phi0: 0.12,
    phi1: 0.16,
    radius0: 7.5,
    radius1: 8.1,
    lx0: 0.0,
    lx1: 0.0,
    ly0: 0.55,
    ly1: 0.55,
    lz0: 0.0,
    lz1: 0.0,
    aperture: 0.006,
  },
];

function createSoftboxScrimTexture(rPeak, gPeak, bPeak) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#020304';
  ctx.fillRect(0, 0, 256, 256);
  const g = ctx.createRadialGradient(128, 128, 14, 128, 128, 124);
  g.addColorStop(0, `rgb(${rPeak}, ${gPeak}, ${bPeak})`);
  g.addColorStop(0.55, `rgb(${Math.round(rPeak * 0.78)}, ${Math.round(gPeak * 0.78)}, ${Math.round(bPeak * 0.8)})`);
  g.addColorStop(0.88, `rgb(${Math.round(rPeak * 0.22)}, ${Math.round(gPeak * 0.22)}, ${Math.round(bPeak * 0.25)})`);
  g.addColorStop(1, 'rgb(3, 4, 6)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

function createMacroStudioEnvironment(renderer) {
  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new Scene();
  envScene.background = new Color(0x020305);

  const keyScrim = createSoftboxScrimTexture(255, 252, 248);
  const warmScrim = createSoftboxScrimTexture(255, 205, 162);
  const coolScrim = createSoftboxScrimTexture(195, 215, 245);

  const mainSoftbox = new Mesh(
    new PlaneGeometry(12.5, 9.2),
    new MeshBasicMaterial({ map: keyScrim, color: new Color(3.8, 3.85, 4.0), side: DoubleSide })
  );
  mainSoftbox.position.set(-2.6, 7.1, -6.1);
  mainSoftbox.lookAt(0, 0.35, 0.3);
  envScene.add(mainSoftbox);

  const topStrip = new Mesh(
    new PlaneGeometry(14, 2.8),
    new MeshBasicMaterial({ map: keyScrim, color: new Color(2.4, 2.45, 2.6), side: DoubleSide })
  );
  topStrip.position.set(1.8, 9.2, 0.2);
  topStrip.lookAt(0, 0.3, 0);
  envScene.add(topStrip);

  const warmBounce = new Mesh(
    new PlaneGeometry(10.5, 5.5),
    new MeshBasicMaterial({ map: warmScrim, color: new Color(2.3, 1.75, 1.28), side: DoubleSide })
  );
  warmBounce.position.set(9.2, 3.4, -3.8);
  warmBounce.lookAt(0, 0.3, 0);
  envScene.add(warmBounce);

  const leftCard = new Mesh(
    new PlaneGeometry(9.5, 5.0),
    new MeshBasicMaterial({ map: coolScrim, color: new Color(1.6, 1.75, 2.0), side: DoubleSide })
  );
  leftCard.position.set(-9.2, 3.8, 1.6);
  leftCard.lookAt(0, 0.3, 0);
  envScene.add(leftCard);

  // Front-right studio fill card + subtle lower-hemisphere warm bounce floor so vertical 90° machined copper cutaway walls read with rich metallic thickness
  const frontFillCard = new Mesh(
    new PlaneGeometry(9.5, 4.6),
    new MeshBasicMaterial({ map: warmScrim, color: new Color(1.45, 1.22, 1.02), side: DoubleSide })
  );
  frontFillCard.position.set(5.4, 2.2, 8.8);
  frontFillCard.lookAt(0, 0.5, 0);
  envScene.add(frontFillCard);

  const lowerBounce = new Mesh(
    new PlaneGeometry(22, 22),
    new MeshBasicMaterial({ map: warmScrim, color: new Color(0.55, 0.44, 0.36), side: DoubleSide })
  );
  lowerBounce.position.set(0, -3.2, 1.5);
  lowerBounce.lookAt(0, 1, 0);
  envScene.add(lowerBounce);

  const rt = pmrem.fromScene(envScene, 0.026);
  pmrem.dispose();
  keyScrim.dispose();
  warmScrim.dispose();
  coolScrim.dispose();
  return rt.texture;
}

const BLACK_PLEXIGLASS_SHADER = {
  name: 'BlackPlexiglassHDRShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uBlurRadius: { value: 0.0038 },
    uBgColor: { value: new Color(0x040507) },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorldPos;
    varying vec3 vViewVec;

    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPosition.xyz;
      vViewVec = cameraPosition - worldPosition.xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPosition;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float uBlurRadius;
    uniform vec3 uBgColor;

    varying vec4 vUv;
    varying vec3 vWorldPos;
    varying vec3 vViewVec;

    void main() {
      float radialDist = length(vWorldPos.xz);
      float studioFade = 1.0 - smoothstep(8.2, 18.5, radialDist);

      if (studioFade <= 0.002) {
        gl_FragColor = vec4(uBgColor, 1.0);
        return;
      }

      vec2 projUv = vUv.xy / max(vUv.w, 0.0001);
      float r = uBlurRadius * (0.45 + smoothstep(2.5, 10.5, radialDist) * 1.45);

      vec3 refl = texture2D(tDiffuse, projUv).rgb * 0.26;
      refl += texture2D(tDiffuse, projUv + vec2( r,  0.0)).rgb * 0.11;
      refl += texture2D(tDiffuse, projUv + vec2(-r,  0.0)).rgb * 0.11;
      refl += texture2D(tDiffuse, projUv + vec2( 0.0,  r)).rgb * 0.11;
      refl += texture2D(tDiffuse, projUv + vec2( 0.0, -r)).rgb * 0.11;
      refl += texture2D(tDiffuse, projUv + vec2( r * 0.72,  r * 0.72)).rgb * 0.075;
      refl += texture2D(tDiffuse, projUv + vec2(-r * 0.72,  r * 0.72)).rgb * 0.075;
      refl += texture2D(tDiffuse, projUv + vec2( r * 0.72, -r * 0.72)).rgb * 0.075;
      refl += texture2D(tDiffuse, projUv + vec2(-r * 0.72, -r * 0.72)).rgb * 0.075;

      vec3 N = vec3(0.0, 1.0, 0.0);
      vec3 V = normalize(vViewVec);
      float ndotv = clamp(dot(N, V), 0.0, 1.0);
      float fresnel = 0.08 + 0.78 * pow(1.0 - ndotv, 3.4);

      vec2 boardBox = abs(vWorldPos.xz) - vec2(5.25, 3.85);
      float boxSdf = length(max(boardBox, 0.0)) + min(max(boardBox.x, boardBox.y), 0.0);
      float underBoardAO = mix(0.24, 1.0, smoothstep(-0.6, 1.35, boxSdf));

      float sheen = 1.0 - smoothstep(0.0, 11.5, radialDist);
      vec3 plexiBase = (uBgColor + vec3(0.0045, 0.0052, 0.0068) * sheen) * underBoardAO;

      float reflStrength = fresnel * studioFade * 0.72 * mix(0.6, 1.0, underBoardAO);
      vec3 surfaceCol = plexiBase + refl * color * reflStrength;
      vec3 finalCol = mix(uBgColor, surfaceCol, studioFade);

      gl_FragColor = vec4(finalCol, 1.0);
    }
  `,
};

export class SiliconVaultScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.rigType = 'gpu'; // 'gpu' (10-layer HDI mainboard) | 'cpu' (270° cutaway copper-coldplate fixture)
    this.workloadId = 'combined';
    this.resMode = '1080p';
    this.resScale = 1.0;
    this.resClampedByDriver = false;

    this.isBenchmarkActive = false;
    this.cinematicMode = false;
    this.autoOrbit = true;
    this.cameraPresetId = 'free'; // 'free' | 'c1'..'c5'
    this.onUserOrbit = null;
    this.onContextLost = null;
    this.onContextRestored = null;
    this.simTime = 0;

    this._activeFocusTarget = new Vector3(-0.15, 0.42, 0.45);
    this._activeAperture = 0.0125;

    this.orbit = {
      theta: 0.44,
      phi: 0.88,
      radius: 10.4,
      targetTheta: 0.44,
      targetPhi: 0.88,
      targetRadius: 10.4,
      lookAt: new Vector3(-0.15, 0.3, 0.18),
      targetLookAt: new Vector3(-0.15, 0.3, 0.18),
      aperture: 0.0125,
      targetAperture: 0.0125,
    };

    this.pointer = {
      active: false,
      pointers: new Map(),
      lastX: 0,
      lastY: 0,
      pinchDist: 0,
    };

    this.hardware = null;
    this.plexiglassFloor = null;

    this._initRenderer();
    // Default to Heavy (Mobile Flagship ~5.4M Tris + SSR + GTAO) on all real hardware GPUs;
    // only fall back to Lite automatically on CPU-emulated SwiftShader/llvmpipe
    this.tierId = this.gpuInfo.isSoftware ? 'lite' : 'heavy';

    this._initScene();
    this.postfx = new PostFXPipeline(this.renderer);
    this._rebuildSceneForConfig();
    this._bindControls();
    this._bindContextEvents();
    this.resize();
  }

  /** The browser can take the GPU away at any time. Draws then do nothing, which would look like a very fast GPU. */
  _bindContextEvents() {
    this.canvas.addEventListener('webglcontextlost', () => this.onContextLost?.());
    this.canvas.addEventListener('webglcontextrestored', () => {
      // Three.js uploads geometry and textures again by itself, but generated environment light has to be redrawn.
      this.scene.environment = createMacroStudioEnvironment(this.renderer);
      this._rebuildSceneForConfig();
      this.onContextRestored?.();
    });
  }

  isContextLost() {
    return this.renderer.getContext().isContextLost();
  }

  _initRenderer() {
    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.outputColorSpace = SRGBColorSpace;

    const gl = this.renderer.getContext();
    this.maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy() || 8);
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096;
    this.maxFboDim = Math.min(maxTex, maxRb);

    this.gpuInfo = {
      rawRenderer: 'WebGL 2.0 GPU',
      cleanRenderer: 'WebGL 2.0 GPU',
      vendor: '',
      isSoftware: false,
      isMasked: false,
      webglVersion: gl instanceof WebGL2RenderingContext ? 'WebGL 2.0' : 'WebGL 1.0',
      maxTextureSize: maxTex,
      maxFboDim: this.maxFboDim,
    };

    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        const raw = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
        const vendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '';
        this.gpuInfo.rawRenderer = raw || 'WebGL 2.0 GPU';
        this.gpuInfo.vendor = vendor;
        this.gpuInfo.isSoftware = /swiftshader|llvmpipe|basic render driver/i.test(raw);
        const parsed = cleanGpuName(raw, vendor);
        this.gpuInfo.cleanRenderer = parsed.name;
        this.gpuInfo.isMasked = parsed.isMasked;
      } else {
        this.gpuInfo.isMasked = true;
        this.gpuInfo.cleanRenderer = 'GPU Masked (Privacy Shield)';
      }
    } catch {
      this.gpuInfo.isMasked = true;
      this.gpuInfo.cleanRenderer = 'GPU Masked (Privacy Shield)';
    }
  }

  _initScene() {
    this.scene = new Scene();
    this.scene.background = new Color(0x030406);
    this.scene.fog = new FogExp2(0x030406, 0.025);
    this.scene.environment = createMacroStudioEnvironment(this.renderer);

    this.camera = new PerspectiveCamera(34, 16 / 9, 0.15, 65);
    this._applyOrbitCamera();

    const ambient = new AmbientLight(0x1b202a, 0.16);
    this.scene.add(ambient);

    this.keyLight = new SpotLight(0xfafcff, 155, 34, 0.62, 0.88, 1.45);
    this.keyLight.position.set(-3.8, 9.6, -5.4);
    this.keyLight.target.position.set(-0.15, 0.3, 0.25);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2.5;
    this.keyLight.shadow.camera.far = 24.0;
    this.keyLight.shadow.bias = -0.00025;
    this.keyLight.shadow.normalBias = 0.012;
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimDirLight = new SpotLight(0xffeadd, 96, 30, 0.58, 0.84, 1.5);
    this.rimDirLight.position.set(7.6, 4.1, -3.6);
    this.rimDirLight.target.position.set(-0.3, 0.25, 0.2);
    this.rimDirLight.castShadow = true;
    this.rimDirLight.shadow.mapSize.set(1024, 1024);
    this.rimDirLight.shadow.camera.near = 2.5;
    this.rimDirLight.shadow.camera.far = 22.0;
    this.rimDirLight.shadow.bias = -0.0003;
    this.rimDirLight.shadow.normalBias = 0.014;
    this.scene.add(this.rimDirLight, this.rimDirLight.target);

    this.fillLight = new PointLight(0xd4e2f7, 7.5, 18, 1.75);
    this.fillLight.position.set(-6.8, 2.8, 4.2);
    this.scene.add(this.fillLight);

    this.copperBounceLight = new PointLight(0xffd7b3, 6.5, 15, 1.8);
    this.copperBounceLight.position.set(4.6, 2.6, -4.6);
    this.scene.add(this.copperBounceLight);
  }

  _rebuildPlexiglassFloor(reflSize) {
    if (this.plexiglassFloor) {
      this.scene.remove(this.plexiglassFloor);
      if (this.plexiglassFloor.getRenderTarget) {
        this.plexiglassFloor.getRenderTarget().dispose();
      }
      this.plexiglassFloor.geometry.dispose();
      this.plexiglassFloor.material.dispose();
    }

    const plexiGeo = new PlaneGeometry(46, 46);
    this.plexiglassFloor = new Reflector(plexiGeo, {
      clipBias: 0.003,
      textureWidth: reflSize,
      textureHeight: reflSize,
      color: 0xe6ecf5,
      multisample: 0,
      shader: BLACK_PLEXIGLASS_SHADER,
    });
    this.plexiglassFloor.rotation.x = -Math.PI / 2;
    this.plexiglassFloor.position.y = -0.22;
    this.scene.add(this.plexiglassFloor);
    this._currentReflSize = reflSize;
  }

  _rebuildSceneForConfig() {
    const tier = LOAD_TIERS[this.tierId];
    const isCpuRig = this.rigType === 'cpu';
    const isGeoStress = !isCpuRig && this.workloadId === 'silicon';
    const isAluStress = !isCpuRig && this.workloadId === 'shader';

    if (!this._assemblyCache) {
      this._assemblyCache = new Map();
    }

    const cacheKey = `${this.rigType}_${this.tierId}_${isGeoStress ? 'geo' : 'base'}`;

    if (this.hardware && this._activeAssemblyKey !== cacheKey) {
      this.scene.remove(this.hardware.group);
      this.hardware = null;
    }

    // Evict stale tier assemblies AND transient geo-stress assemblies so VRAM stays strictly bounded
    for (const [k, asm] of this._assemblyCache.entries()) {
      const keepPeerBase =
        this.tierId !== 'extreme' &&
        !k.endsWith('_geo') &&
        k.includes(`_${this.tierId}_`);
      if (k !== cacheKey && !keepPeerBase) {
        this.scene.remove(asm.group);
        asm.dispose();
        this._assemblyCache.delete(k);
      }
    }

    let newlyAdded = false;
    if (!this.hardware) {
      let cached = this._assemblyCache.get(cacheKey);
      if (!cached) {
        cached = isCpuRig
          ? buildCpuValidationAssembly({
              tierConfig: tier,
              geometryBoost: false,
              maxAnisotropy: this.maxAnisotropy,
            })
          : buildMainboardAssembly({
              tierConfig: tier,
              geometryBoost: isGeoStress,
              maxAnisotropy: this.maxAnisotropy,
            });
        this._assemblyCache.set(cacheKey, cached);
      }
      this.hardware = cached;
      this._activeAssemblyKey = cacheKey;
      this.scene.add(this.hardware.group);
      newlyAdded = true;
    }

    const safeReflSize = Math.min(this.maxFboDim, tier.reflSize);
    if (this._currentReflSize !== safeReflSize) {
      this._rebuildPlexiglassFloor(safeReflSize);
    }

    const safeShadowSize = Math.min(this.maxFboDim, tier.shadowSize);
    if (this.keyLight.shadow.mapSize.x !== safeShadowSize) {
      this.keyLight.shadow.mapSize.set(safeShadowSize, safeShadowSize);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }

    const useSecondaryShadow = this.tierId !== 'lite';
    const rimShadowSize = Math.min(this.maxFboDim, Math.max(1024, Math.round(safeShadowSize * 0.5)));
    if (this.rimDirLight.castShadow !== useSecondaryShadow || this.rimDirLight.shadow.mapSize.x !== rimShadowSize) {
      this.rimDirLight.castShadow = useSecondaryShadow;
      this.rimDirLight.shadow.mapSize.set(rimShadowSize, rimShadowSize);
      if (this.rimDirLight.shadow.map) {
        this.rimDirLight.shadow.map.dispose();
        this.rimDirLight.shadow.map = null;
      }
    }

    const ssrSteps = isAluStress
      ? Math.min(120, Math.max(44, Math.round(tier.ssrSteps * 1.9 + 28)))
      : isGeoStress
        ? Math.round(tier.ssrSteps * 0.5)
        : tier.ssrSteps;

    const ssrRays = isAluStress ? Math.min(4, tier.ssrRays + 1) : tier.ssrRays;
    const aoSamples = isAluStress ? Math.min(56, Math.round(tier.aoSamples * 1.45 + 8)) : tier.aoSamples;
    const dofSamples = isAluStress ? Math.min(32, Math.max(16, tier.dofSamples + 8)) : tier.dofSamples;

    this.postfx.configure({
      aoSamples,
      ssrSteps,
      ssrRays,
      dofSamples,
      bloomStrength: 0.2,
      aperture: this._activeAperture,
    });

    if (newlyAdded) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // Ignore if driver skips precompile
      }
    }

    this.resize();
  }

  getActiveCameraShots() {
    return this.rigType === 'cpu' ? CPU_CAMERA_SHOTS : CAMERA_SHOTS;
  }

  setRigType(nextRigType) {
    const clean = nextRigType === 'cpu' ? 'cpu' : 'gpu';
    if (this.rigType === clean && this.hardware) return;
    this.rigType = clean;
    this._rebuildSceneForConfig();
    this.setCameraPreset('free', true);
  }

  setThermalLoad(normLoad = 0) {
    if (this.hardware && typeof this.hardware.setThermalLoad === 'function') {
      this.hardware.setThermalLoad(normLoad);
    }
  }

  setWorkload(workloadId) {
    if (!WORKLOADS[workloadId]) return;
    this.workloadId = workloadId;
    if (this.rigType === 'gpu') {
      this._rebuildSceneForConfig();
    }
  }

  setTier(tierId) {
    if (!LOAD_TIERS[tierId]) return;
    this.tierId = tierId;
    this._rebuildSceneForConfig();
  }

  setResolutionMode(modeId) {
    if (!RESOLUTION_MODES[modeId]) return { clamped: false };
    this.resMode = modeId;
    this.resize();
    return { clamped: this.resClampedByDriver, width: this.renderWidth, height: this.renderHeight };
  }

  setResolutionScale(scale) {
    this.resScale = Math.max(0.5, Math.min(2.0, Number(scale) || 1.0));
    this.resize();
  }

  /** While active, the render size and camera aspect are frozen, so resizing the window cannot change the workload. */
  setBenchmarkActive(active) {
    this.isBenchmarkActive = active;
    this.resize();
  }

  setCinematicMode(enabled) {
    this.cinematicMode = enabled;
  }

  setAutoOrbit(enabled) {
    this.autoOrbit = enabled;
  }

  setCameraPreset(presetId, snapImmediate = false) {
    const shots = this.getActiveCameraShots();
    if (presetId === 'free' || !presetId) {
      this.cameraPresetId = 'free';
      if (this.rigType === 'cpu') {
        this.orbit.targetTheta = 0.78;
        this.orbit.targetPhi = 0.86;
        this.orbit.targetRadius = 8.25;
        this.orbit.targetLookAt.set(0.0, 0.56, 0.04);
        this.orbit.targetAperture = 0.0115;
      } else {
        this.orbit.targetTheta = 0.44;
        this.orbit.targetPhi = 0.88;
        this.orbit.targetRadius = 10.4;
        this.orbit.targetLookAt.set(-0.15, 0.3, 0.18);
        this.orbit.targetAperture = 0.0125;
      }
      if (snapImmediate) {
        this.orbit.theta = this.orbit.targetTheta;
        this.orbit.phi = this.orbit.targetPhi;
        this.orbit.radius = this.orbit.targetRadius;
        this.orbit.lookAt.copy(this.orbit.targetLookAt);
        this.orbit.aperture = this.orbit.targetAperture;
        this._applyOrbitCamera(0);
      }
      return null;
    }

    const shot = shots.find((s) => s.id === presetId);
    if (!shot) return null;
    this.cameraPresetId = shot.id;
    this.orbit.targetTheta = (shot.theta0 + shot.theta1) * 0.5;
    this.orbit.targetPhi = (shot.phi0 + shot.phi1) * 0.5;
    this.orbit.targetRadius = (shot.radius0 + shot.radius1) * 0.5;
    this.orbit.targetLookAt.set(
      (shot.lx0 + shot.lx1) * 0.5,
      (shot.ly0 + shot.ly1) * 0.5,
      (shot.lz0 + shot.lz1) * 0.5
    );
    this.orbit.targetAperture = shot.aperture;
    if (snapImmediate) {
      this.orbit.theta = this.orbit.targetTheta;
      this.orbit.phi = this.orbit.targetPhi;
      this.orbit.radius = this.orbit.targetRadius;
      this.orbit.lookAt.copy(this.orbit.targetLookAt);
      this.orbit.aperture = this.orbit.targetAperture;
      this._applyOrbitCamera(0);
    }
    return shot;
  }

  resetCamera() {
    this.setCameraPreset('free');
  }

  _getAspectZoom() {
    const aspect = this.camera ? this.camera.aspect || 16 / 9 : 16 / 9;
    if (aspect >= 1.48) return 1.0;
    return Math.min(2.15, Math.max(1.0, Math.pow(1.48 / Math.max(0.4, aspect), 0.76)));
  }

  resize() {
    const parent = this.canvas.parentElement;
    const cssW = Math.max(280, parent ? parent.clientWidth : window.innerWidth);
    const cssH = Math.max(220, parent ? parent.clientHeight : window.innerHeight);
    const displayAspect = cssW / cssH;

    const tier = LOAD_TIERS[this.tierId] || LOAD_TIERS.heavy;
    const mode = RESOLUTION_MODES[this.resMode] || RESOLUTION_MODES['1080p'];

    if (this.isBenchmarkActive && this.rigType !== 'cpu') {
      this.renderer.setSize(cssW, cssH, false);
      this.postfx.setSize(this.renderWidth, this.renderHeight, displayAspect, true);
      return;
    }
    this.resClampedByDriver = false;

    // In CPU mode, render full-bleed to the device viewport aspect ratio (eliminates 16:9 letterbox bars on portrait phones!)
    if (mode.locked && this.rigType !== 'cpu') {
      let targetW = mode.width;
      let targetH = mode.height;
      if (targetW > this.maxFboDim || targetH > this.maxFboDim) {
        const down = this.maxFboDim / Math.max(targetW, targetH);
        targetW = Math.max(640, Math.round(targetW * down));
        targetH = Math.max(360, Math.round(targetH * down));
        this.resClampedByDriver = true;
      }

      const displayDpr = Math.min(window.devicePixelRatio || 1, 2.0);
      this.renderer.setPixelRatio(displayDpr);
      this.renderer.setSize(cssW, cssH, false);

      this.camera.aspect = 16 / 9;
      this.camera.updateProjectionMatrix();

      this.renderWidth = targetW;
      this.renderHeight = targetH;
      if (this.postfx) {
        this.postfx.setSize(this.renderWidth, this.renderHeight, displayAspect, true);
      }
    } else {
      const maxModeDpr = this.rigType === 'cpu' ? Math.min(1.65, tier.maxDpr) : tier.maxDpr;
      const nativeDpr = Math.min(window.devicePixelRatio || 1, maxModeDpr);
      const scaleMult = this.rigType === 'cpu' ? 1.0 : this.resScale;
      const effectiveRatio = Math.max(0.5, nativeDpr * scaleMult);

      let targetW = Math.round(cssW * effectiveRatio);
      let targetH = Math.round(cssH * effectiveRatio);
      if (targetW > this.maxFboDim || targetH > this.maxFboDim) {
        const down = this.maxFboDim / Math.max(targetW, targetH);
        targetW = Math.round(targetW * down);
        targetH = Math.round(targetH * down);
        this.resClampedByDriver = true;
      }

      const displayDpr = Math.min(effectiveRatio, 2.25);
      this.renderer.setPixelRatio(displayDpr);
      this.renderer.setSize(cssW, cssH, false);

      this.camera.aspect = displayAspect;
      this.camera.updateProjectionMatrix();

      this.renderWidth = targetW;
      this.renderHeight = targetH;
      if (this.postfx) {
        this.postfx.setSize(this.renderWidth, this.renderHeight, displayAspect, false);
      }
    }
    if (this.postfx && this.scene && this.camera) {
      this._needsResizeRedraw = true;
    }
  }

  getRenderStats() {
    const mode = RESOLUTION_MODES[this.resMode] || RESOLUTION_MODES['1080p'];
    return {
      width: this.renderWidth || this.canvas.width,
      height: this.renderHeight || this.canvas.height,
      resMode: mode.id,
      resLabel: mode.label,
      resShortTag: mode.shortTag,
      resLocked: mode.locked,
      resClamped: this.resClampedByDriver,
      calls: this._lastFrameCalls || 0,
      triangles: this._lastFrameTriangles || 0,
      geometries: this.renderer.info.memory.geometries,
      gpu: this.gpuInfo,
    };
  }

  _notifyManualTakeover() {
    if (this.cameraPresetId !== 'free') {
      this.cameraPresetId = 'free';
      if (typeof this.onUserOrbit === 'function') {
        this.onUserOrbit('free');
      }
    }
  }

  _bindControls() {
    const el = this.canvas;
    el.style.touchAction = 'none';

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.pointer.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointer.pointers.size === 1) {
        this.pointer.active = true;
        this.pointer.lastX = e.clientX;
        this.pointer.lastY = e.clientY;
      } else if (this.pointer.pointers.size === 2) {
        const pts = [...this.pointer.pointers.values()];
        this.pointer.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (!this.pointer.pointers.has(e.pointerId)) return;
      this.pointer.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.isBenchmarkActive) return;

      if (this.pointer.pointers.size === 1 && this.pointer.active) {
        const dx = e.clientX - this.pointer.lastX;
        const dy = e.clientY - this.pointer.lastY;
        if (Math.abs(dx) + Math.abs(dy) > 1.5) this._notifyManualTakeover();
        this.pointer.lastX = e.clientX;
        this.pointer.lastY = e.clientY;
        this.orbit.targetTheta -= dx * 0.006;
        this.orbit.targetPhi = Math.max(0.08, Math.min(1.47, this.orbit.targetPhi - dy * 0.005));
      } else if (this.pointer.pointers.size === 2) {
        this._notifyManualTakeover();
        const pts = [...this.pointer.pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const delta = this.pointer.pinchDist - dist;
        this.pointer.pinchDist = dist;
        this.orbit.targetRadius = Math.max(2.6, Math.min(18.5, this.orbit.targetRadius + delta * 0.024));
      }
    });

    const release = (e) => {
      this.pointer.pointers.delete(e.pointerId);
      if (this.pointer.pointers.size === 0) {
        this.pointer.active = false;
      }
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);

    el.addEventListener(
      'wheel',
      (e) => {
        if (this.isBenchmarkActive) return;
        e.preventDefault();
        this._notifyManualTakeover();
        this.orbit.targetRadius = Math.max(
          2.6,
          Math.min(18.5, this.orbit.targetRadius + e.deltaY * 0.0052)
        );
      },
      { passive: false }
    );
  }

  _applyOrbitCamera(swayOffset = 0) {
    const { theta, phi, radius, lookAt, aperture } = this.orbit;
    const effTheta = theta + swayOffset;
    const effR = radius * this._getAspectZoom();
    this.camera.position.set(
      lookAt.x + effR * Math.sin(phi) * Math.sin(effTheta),
      lookAt.y + effR * Math.cos(phi),
      lookAt.z + effR * Math.sin(phi) * Math.cos(effTheta)
    );
    this.camera.lookAt(lookAt);

    // Focus tracks the active camera target (or bare silicon die in wide free orbit)
    if (this.cameraPresetId === 'free' && this.hardware) {
      this._activeFocusTarget.copy(this.hardware.focalPoint);
    } else {
      this._activeFocusTarget.copy(lookAt);
    }
    this._activeAperture = aperture;
  }

  /**
   * 15-second Deterministic 5-Shot Cinema-Cut Benchmark Choreography (5 shots × 3.0s = 15.0s loop):
   * Every standard benchmark duration (15s, 30s, 60s, 180s, 300s, 600s) executes an exact integer number
   * of complete 5-shot cycles (1, 2, 4, 12, 20, 40 loops) so workload mix & loop-to-loop thermal stability are 100% invariant!
   */
  _applyDeterministicBenchmarkCamera(cycleTime) {
    const shots = this.getActiveCameraShots();
    const loopSec = 15;
    const cyclePos = ((cycleTime % loopSec) + loopSec) % loopSec;
    const shotCount = shots.length; // 5 shots × 3.0s each
    const shotDur = loopSec / shotCount;
    const shotIdx = Math.min(shotCount - 1, Math.floor(cyclePos / shotDur));
    const localU = (cyclePos - shotIdx * shotDur) / shotDur;
    const k = localU * localU * (3 - 2 * localU) * 0.45 + localU * 0.55;

    const s = shots[shotIdx];
    const theta = s.theta0 + (s.theta1 - s.theta0) * k;
    const phi = s.phi0 + (s.phi1 - s.phi0) * k;
    const radius = s.radius0 + (s.radius1 - s.radius0) * k;
    const lx = s.lx0 + (s.lx1 - s.lx0) * k;
    const ly = s.ly0 + (s.ly1 - s.ly0) * k;
    const lz = s.lz0 + (s.lz1 - s.lz0) * k;

    const effR = radius * this._getAspectZoom();
    this.camera.position.set(
      lx + effR * Math.sin(phi) * Math.sin(theta),
      ly + effR * Math.cos(phi),
      lz + effR * Math.sin(phi) * Math.cos(theta)
    );
    this._activeFocusTarget.set(lx, ly, lz);
    this.camera.lookAt(this._activeFocusTarget);
    this._activeAperture = s.aperture;
  }

  getBenchmarkActLabel(cycleTime) {
    const shots = this.getActiveCameraShots();
    const loopSec = 15;
    const cyclePos = ((cycleTime % loopSec) + loopSec) % loopSec;
    const shotCount = shots.length;
    const shotIdx = Math.min(shotCount - 1, Math.floor(cyclePos / (loopSec / shotCount)));
    return shots[shotIdx].actTitle;
  }

  /** Draws one frame. `present: false` skips the copy to the screen, for tests that must not wait for the display. */
  update(dtSec, deterministicClockSec = null, present = true) {
    const clampedDt = Math.min(dtSec, 0.1);
    const t = deterministicClockSec !== null ? deterministicClockSec : (this.simTime += clampedDt);

    this.keyLight.position.set(
      -4.2 + Math.sin(t * 0.35) * 1.4,
      10.5 + Math.cos(t * 0.28) * 0.4,
      -5.8 + Math.cos(t * 0.35) * 1.2
    );

    if (this.isBenchmarkActive || this.cinematicMode) {
      this._applyDeterministicBenchmarkCamera(t);
    } else {
      let presetSway = 0;
      if (this.autoOrbit && !this.pointer.active) {
        if (this.cameraPresetId === 'free') {
          this.orbit.targetTheta += clampedDt * 0.065;
        } else {
          // Subtle micro-slider breathing while holding a fixed inspection preset
          presetSway = Math.sin(t * 0.55) * 0.035;
        }
      }
      const lerp = 1 - Math.exp(-clampedDt * 8.5);
      this.orbit.theta += (this.orbit.targetTheta - this.orbit.theta) * lerp;
      this.orbit.phi += (this.orbit.targetPhi - this.orbit.phi) * lerp;
      this.orbit.radius += (this.orbit.targetRadius - this.orbit.radius) * lerp;
      this.orbit.lookAt.lerp(this.orbit.targetLookAt, lerp);
      this.orbit.aperture += (this.orbit.targetAperture - this.orbit.aperture) * lerp;
      this._applyOrbitCamera(presetSway);
    }

    const prevAutoReset = this.renderer.info.autoReset;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();

    const focusDist = this.camera.position.distanceTo(this._activeFocusTarget);
    this.postfx.configure({
      focusDist,
      aperture: this._activeAperture,
    });

    this.postfx.render(this.scene, this.camera, t, present);

    this._lastFrameTriangles = this.renderer.info.render.triangles;
    this._lastFrameCalls = this.renderer.info.render.calls;
    this.renderer.info.autoReset = prevAutoReset;
  }

  captureSnapshot(maxWidth = 720) {
    this.postfx.render(this.scene, this.camera, this.simTime);
    return this.postfx.captureCompositeJpeg(maxWidth);
  }
}
