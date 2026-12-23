import {
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
} from 'three';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Multi-Pass Exact-Resolution Offscreen HDR Post-Processing & 16:9 Hardware Blit Pipeline:
 *  - Pass 1 (hdrTarget @ W×H): Linear HDR 3D PBR + Dual Shadows + Planar Black Plexiglass Reflection
 *  - Pass 2 (shadedTarget @ W×H): Vogel-Spiral Horizon GTAO + Multi-Ray Screen-Space Raymarched Reflections (SSR)
 *  - Pass 3 (compositeTarget @ W×H): 45mm Macro Bokeh Depth-of-Field (preserving GTAO/SSR in bokeh!) + Specular Bloom + ACES + sRGB
 *  - Pass 4 (Screen Backbuffer): Aspect-accurate 16:9 fitted presentation over #030406 studio void (or 1:1 Native)
 */
export class PostFXPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.width = 1920;
    this.height = 1080;
    this.displayAspect = 16 / 9;
    this.lockAspect = true;

    const gl = renderer.getContext();
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const hasHalfFloatFboExt = isWebGL2
      ? Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
      : Boolean(gl.getExtension('EXT_color_buffer_half_float'));
    let hdrType = hasHalfFloatFboExt ? HalfFloatType : UnsignedByteType;

    // Probe a tiny 4x4 HalfFloat FBO once on mobile WebViews to guarantee FRAMEBUFFER_COMPLETE
    if (hdrType === HalfFloatType) {
      try {
        const probe = new WebGLRenderTarget(4, 4, { format: RGBAFormat, type: HalfFloatType, depthBuffer: false });
        renderer.setRenderTarget(probe);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        renderer.setRenderTarget(null);
        probe.dispose();
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
          hdrType = UnsignedByteType;
        }
      } catch {
        hdrType = UnsignedByteType;
      }
    }

    this.depthTexture = new DepthTexture(this.width, this.height);
    this.depthTexture.type = UnsignedIntType;
    this.depthTexture.minFilter = NearestFilter;
    this.depthTexture.magFilter = NearestFilter;

    // Pass 1 Target: Raw HDR PBR + Hardware Depth
    this.hdrTarget = new WebGLRenderTarget(this.width, this.height, {
      format: RGBAFormat,
      type: hdrType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: this.depthTexture,
    });

    // Pass 2 Target: GTAO + SSR Shaded HDR (RGB) + Linear View Depth (Alpha)
    this.shadedTarget = new WebGLRenderTarget(this.width, this.height, {
      format: RGBAFormat,
      type: hdrType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    // Pass 3 Target: Bokeh DoF + Specular Bloom + ACES Tone-Mapped sRGB Output (exact W×H)
    this.compositeTarget = new WebGLRenderTarget(this.width, this.height, {
      format: RGBAFormat,
      type: UnsignedByteType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.orthoCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new PlaneGeometry(2, 2);
    this._quadGeo = quadGeo;

    // ========================================================================
    // PASS 2 MATERIAL: Horizon GTAO + Multi-Ray Screen-Space Reflections (SSR)
    // ========================================================================
    this.aoSsrMaterial = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.hdrTarget.texture },
        tDepth: { value: this.depthTexture },
        uResolution: { value: new Vector2(this.width, this.height) },
        uCameraNear: { value: 0.15 },
        uCameraFar: { value: 65.0 },
        uProj: { value: new Matrix4() },
        uInvProj: { value: new Matrix4() },
        uTime: { value: 0 },
        uAoSamples: { value: 24 },
        uAoIntensity: { value: 1.25 },
        uSsrSteps: { value: 32 },
        uSsrRays: { value: 1 },
        uSsrStrength: { value: 0.34 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        precision highp float;

        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform vec2 uResolution;
        uniform float uCameraNear;
        uniform float uCameraFar;
        uniform mat4 uProj;
        uniform mat4 uInvProj;
        uniform float uTime;

        uniform int uAoSamples;
        uniform float uAoIntensity;
        uniform int uSsrSteps;
        uniform int uSsrRays;
        uniform float uSsrStrength;

        varying vec2 vUv;

        float ign(vec2 pixelCoord) {
          vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
          return fract(magic.z * fract(dot(pixelCoord, magic.xy)));
        }

        vec3 getViewPos(vec2 uv, float depth) {
          vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec4 viewPos = uInvProj * ndc;
          return viewPos.xyz / max(viewPos.w, 0.00001);
        }

        vec3 reconstructNormal(vec2 uv, vec3 P, vec2 texel) {
          float dL = texture2D(tDepth, uv - vec2(texel.x, 0.0)).x;
          float dR = texture2D(tDepth, uv + vec2(texel.x, 0.0)).x;
          float dD = texture2D(tDepth, uv - vec2(0.0, texel.y)).x;
          float dU = texture2D(tDepth, uv + vec2(0.0, texel.y)).x;

          vec3 PL = getViewPos(uv - vec2(texel.x, 0.0), dL);
          vec3 PR = getViewPos(uv + vec2(texel.x, 0.0), dR);
          vec3 PD = getViewPos(uv - vec2(0.0, texel.y), dD);
          vec3 PU = getViewPos(uv + vec2(0.0, texel.y), dU);

          vec3 dPdx = (abs(PR.z - P.z) < abs(P.z - PL.z)) ? (PR - P) : (P - PL);
          vec3 dPdy = (abs(PU.z - P.z) < abs(P.z - PD.z)) ? (PU - P) : (P - PD);
          return normalize(cross(dPdx, dPdy));
        }

        void main() {
          vec2 texel = 1.0 / uResolution;
          vec3 baseHdr = texture2D(tColor, vUv).rgb;
          float centerDepth = texture2D(tDepth, vUv).x;

          if (centerDepth >= 0.9998) {
            gl_FragColor = vec4(baseHdr, -1.0);
            return;
          }

          vec3 P = getViewPos(vUv, centerDepth);
          float linearDist = -P.z;
          vec3 N = reconstructNormal(vUv, P, texel);

          float noise = ign(gl_FragCoord.xy + vec2(fract(uTime * 0.37) * 17.0, 0.0));
          const float goldenAngle = 2.39996323;

          // 1. Vogel-Spiral Horizon Screen-Space Ambient Occlusion (GTAO)
          float ao = 1.0;
          if (uAoSamples > 0) {
            float occ = 0.0;
            float radiusWorld = 0.28;
            float radiusUv = clamp(radiusWorld / max(linearDist, 0.5), 0.004, 0.055);
            float invSamples = 1.0 / float(uAoSamples);

            for (int i = 0; i < 64; i++) {
              if (i >= uAoSamples) break;
              float fi = float(i);
              float r = sqrt((fi + 0.5) * invSamples) * radiusUv;
              float theta = fi * goldenAngle + noise * 6.2831853;
              vec2 sampleUv = vUv + vec2(cos(theta), sin(theta)) * r * vec2(uResolution.y / uResolution.x, 1.0);

              float sd = texture2D(tDepth, sampleUv).x;
              if (sd < 0.9998) {
                vec3 S = getViewPos(sampleUv, sd);
                vec3 diff = S - P;
                float dist = length(diff);
                if (dist > 0.0005 && dist < radiusWorld * 1.65) {
                  float horizon = max(0.0, dot(N, diff / dist) - 0.08);
                  float atten = 1.0 - smoothstep(radiusWorld * 0.25, radiusWorld * 1.65, dist);
                  occ += horizon * atten;
                }
              }
            }
            ao = clamp(1.0 - (occ * invSamples) * uAoIntensity * 2.1, 0.22, 1.0);
          }

          // 2. Multi-Ray Screen-Space Raymarched Reflections & Radiosity (SSR)
          vec3 ssrAccum = vec3(0.0);
          float ssrWeight = 0.0;

          if (uSsrSteps > 0 && linearDist < 22.0) {
            vec3 V = normalize(P);
            vec3 T = normalize(cross(abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), N));
            vec3 B = cross(N, T);
            float fresnel = 0.16 + 0.72 * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 3.0);

            for (int rayIdx = 0; rayIdx < 4; rayIdx++) {
              if (rayIdx >= uSsrRays) break;
              float rSeed = fract(noise + float(rayIdx) * 0.381966);
              float ang = (rSeed + float(rayIdx) * 0.25) * 6.2831853;
              float spread = float(rayIdx) * 0.095;
              vec3 H = normalize(N + (T * cos(ang) + B * sin(ang)) * spread);
              vec3 R = reflect(V, H);

              if (R.z < 0.65) {
                float maxRayLen = 2.6;
                float stepLen = maxRayLen / float(uSsrSteps);
                vec3 rayPos = P + N * 0.014 + R * (stepLen * (0.35 + 0.65 * rSeed));
                vec3 stepVec = R * stepLen;

                for (int s = 0; s < 128; s++) {
                  if (s >= uSsrSteps) break;
                  rayPos += stepVec;
                  if (-rayPos.z < uCameraNear || -rayPos.z > uCameraFar) break;

                  vec4 clip = uProj * vec4(rayPos, 1.0);
                  vec2 rUv = (clip.xy / max(clip.w, 0.0001)) * 0.5 + 0.5;
                  if (rUv.x < 0.01 || rUv.x > 0.99 || rUv.y < 0.01 || rUv.y > 0.99) break;

                  float sceneD = texture2D(tDepth, rUv).x;
                  if (sceneD < 0.9998) {
                    vec3 sceneP = getViewPos(rUv, sceneD);
                    float penetration = sceneP.z - rayPos.z;
                    if (penetration > 0.0 && penetration < (0.11 + stepLen * 1.8)) {
                      float edgeFade = smoothstep(0.0, 0.08, rUv.x) * smoothstep(1.0, 0.92, rUv.x)
                                     * smoothstep(0.0, 0.08, rUv.y) * smoothstep(1.0, 0.92, rUv.y);
                      float distFade = 1.0 - float(s) / float(uSsrSteps);
                      vec3 hitCol = min(texture2D(tColor, rUv).rgb, vec3(6.0));
                      ssrAccum += hitCol * edgeFade * distFade * fresnel;
                      ssrWeight += 1.0;
                      break;
                    }
                  }
                }
              }
            }
          }

          vec3 shadedHdr = baseHdr * ao;
          if (ssrWeight > 0.0) {
            shadedHdr += (ssrAccum / float(max(uSsrRays, 1))) * uSsrStrength;
          }

          gl_FragColor = vec4(shadedHdr, linearDist);
        }
      `,
    });

    this.aoSsrScene = new Scene();
    const aoQuad = new Mesh(quadGeo, this.aoSsrMaterial);
    aoQuad.frustumCulled = false;
    this.aoSsrScene.add(aoQuad);

    // ========================================================================
    // PASS 3 MATERIAL: Physical 45mm Macro Bokeh DoF + Bloom + ACES + sRGB
    // ========================================================================
    this.dofToneMaterial = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tShaded: { value: this.shadedTarget.texture },
        uResolution: { value: new Vector2(this.width, this.height) },
        uFocusDist: { value: 8.8 },
        uAperture: { value: 0.013 },
        uExposure: { value: 1.22 },
        uTime: { value: 0 },
        uDofSamples: { value: 16 },
        uBloomStrength: { value: 0.22 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        precision highp float;

        uniform sampler2D tShaded;
        uniform vec2 uResolution;
        uniform float uFocusDist;
        uniform float uAperture;
        uniform float uExposure;
        uniform float uTime;
        uniform int uDofSamples;
        uniform float uBloomStrength;

        varying vec2 vUv;

        float ign(vec2 pixelCoord) {
          vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
          return fract(magic.z * fract(dot(pixelCoord, magic.xy)));
        }

        vec3 acesFilmic(vec3 x) {
          const float a = 2.51;
          const float b = 0.03;
          const float c = 2.43;
          const float d = 0.59;
          const float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        void main() {
          vec4 centerSample = texture2D(tShaded, vUv);
          vec3 shadedHdr = centerSample.rgb;
          float linearDist = centerSample.a;
          bool isGeometry = linearDist > 0.0;

          if (uDofSamples > 0) {
            float noise = ign(gl_FragCoord.xy + vec2(fract(uTime * 0.29) * 19.0, 3.0));
            const float goldenAngle = 2.39996323;

            float coc = isGeometry
              ? clamp(abs(linearDist - uFocusDist) / max(uFocusDist, 0.85) * uAperture, 0.0, 0.009)
              : 0.0032;

            vec3 dofAccum = shadedHdr;
            float dofW = 1.0;
            vec3 bloomAccum = max(vec3(0.0), shadedHdr - vec3(1.15));

            float invDof = 1.0 / float(uDofSamples);
            vec2 aspectCorr = vec2(uResolution.y / uResolution.x, 1.0);

            for (int k = 0; k < 36; k++) {
              if (k >= uDofSamples) break;
              float fk = float(k);
              float rad = sqrt((fk + 0.5) * invDof);
              float ang = fk * goldenAngle + noise * 6.2831853;
              vec2 dir = vec2(cos(ang), sin(ang)) * aspectCorr;

              if (coc > 0.0003) {
                vec2 bUv = clamp(vUv + dir * rad * coc, vec2(0.001), vec2(0.999));
                vec4 tap = texture2D(tShaded, bUv);
                float tapDist = tap.a > 0.0 ? tap.a : (uFocusDist + 12.0);
                float bCoc = clamp(abs(tapDist - uFocusDist) / max(uFocusDist, 0.85) * uAperture, 0.0, 0.009);
                // Prevent crisp in-focus foreground components from bleeding into soft background bokeh
                float w = (isGeometry && tapDist < linearDist - 0.14) ? smoothstep(0.0002, 0.0024, bCoc) : 1.0;
                dofAccum += tap.rgb * w;
                dofW += w;
              }

              vec2 gUv = clamp(vUv + dir * rad * 0.016, vec2(0.001), vec2(0.999));
              vec3 gCol = texture2D(tShaded, gUv).rgb;
              bloomAccum += max(vec3(0.0), gCol - vec3(1.22)) * (1.15 - rad * 0.65);
            }

            shadedHdr = (dofAccum / dofW) + (bloomAccum * invDof) * uBloomStrength;
          }

          vec3 mapped = acesFilmic(shadedHdr * uExposure);
          mapped = mix(mapped, mapped * mapped * (3.0 - 2.0 * mapped), 0.18);

          vec2 vigUv = vUv - 0.5;
          float vig = 1.0 - dot(vigUv, vigUv) * 0.42;
          mapped *= clamp(vig, 0.62, 1.0);

          vec3 srgb = pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.2));
          gl_FragColor = vec4(srgb, 1.0);
        }
      `,
    });

    this.dofToneScene = new Scene();
    const dofQuad = new Mesh(quadGeo, this.dofToneMaterial);
    dofQuad.frustumCulled = false;
    this.dofToneScene.add(dofQuad);

    // ========================================================================
    // PASS 4 MATERIAL: Strict 16:9 Fitted Display Blit (or 1:1 Native)
    // ========================================================================
    this.blitMaterial = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tComposite: { value: this.compositeTarget.texture },
        uDisplayAspect: { value: 16 / 9 },
        uRenderAspect: { value: 16 / 9 },
        uLockAspect: { value: 1.0 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
        precision highp float;

        uniform sampler2D tComposite;
        uniform float uDisplayAspect;
        uniform float uRenderAspect;
        uniform float uLockAspect;

        varying vec2 vUv;

        void main() {
          vec2 fitUv = vUv;
          vec3 bgVoid = vec3(3.0 / 255.0, 4.0 / 255.0, 6.0 / 255.0);
          if (uLockAspect > 0.5) {
            if (uDisplayAspect > uRenderAspect) {
              float scaleX = uDisplayAspect / max(uRenderAspect, 0.01);
              fitUv.x = (vUv.x - 0.5) * scaleX + 0.5;
            } else {
              float scaleY = uRenderAspect / max(uDisplayAspect, 0.01);
              fitUv.y = (vUv.y - 0.5) * scaleY + 0.5;
            }

            if (fitUv.x < 0.0 || fitUv.x > 1.0 || fitUv.y < 0.0 || fitUv.y > 1.0) {
              gl_FragColor = vec4(bgVoid, 1.0);
              return;
            }

            // Soft studio edge vignette into #030406 obsidian void so 16:9 letterbox has zero harsh seam on mobile portrait
            float edgeX = uDisplayAspect > uRenderAspect ? smoothstep(0.0, 0.045, min(fitUv.x, 1.0 - fitUv.x)) : 1.0;
            float edgeY = uDisplayAspect < uRenderAspect ? smoothstep(0.0, 0.065, min(fitUv.y, 1.0 - fitUv.y)) : 1.0;
            vec3 sampleCol = texture2D(tComposite, fitUv).rgb;
            gl_FragColor = vec4(mix(bgVoid, sampleCol, edgeX * edgeY), 1.0);
            return;
          }

          gl_FragColor = texture2D(tComposite, fitUv);
        }
      `,
    });

    this.blitScene = new Scene();
    const blitQuad = new Mesh(quadGeo, this.blitMaterial);
    blitQuad.frustumCulled = false;
    this.blitScene.add(blitQuad);
  }

  setSize(renderWidth, renderHeight, displayAspect = renderWidth / Math.max(1, renderHeight), lockAspect = true) {
    const w = Math.max(2, Math.round(renderWidth));
    const h = Math.max(2, Math.round(renderHeight));
    this.displayAspect = Math.max(0.2, displayAspect);
    this.lockAspect = Boolean(lockAspect);

    this.blitMaterial.uniforms.uDisplayAspect.value = this.displayAspect;
    this.blitMaterial.uniforms.uRenderAspect.value = w / h;
    this.blitMaterial.uniforms.uLockAspect.value = this.lockAspect ? 1.0 : 0.0;

    if (this.width === w && this.height === h) return;
    this.width = w;
    this.height = h;
    if (this.depthTexture) {
      this.depthTexture.dispose();
    }
    this.depthTexture = new DepthTexture(w, h);
    this.depthTexture.type = UnsignedIntType;
    this.depthTexture.minFilter = NearestFilter;
    this.depthTexture.magFilter = NearestFilter;
    this.hdrTarget.depthTexture = this.depthTexture;
    this.hdrTarget.setSize(w, h);
    this.shadedTarget.setSize(w, h);
    this.compositeTarget.setSize(w, h);
    this.aoSsrMaterial.uniforms.tDepth.value = this.depthTexture;
    this.aoSsrMaterial.uniforms.uResolution.value.set(w, h);
    this.dofToneMaterial.uniforms.uResolution.value.set(w, h);
  }

  configure({ aoSamples, ssrSteps, ssrRays, dofSamples, bloomStrength, focusDist, aperture }) {
    const uAo = this.aoSsrMaterial.uniforms;
    const uDof = this.dofToneMaterial.uniforms;
    if (aoSamples !== undefined) uAo.uAoSamples.value = aoSamples;
    if (ssrSteps !== undefined) uAo.uSsrSteps.value = ssrSteps;
    if (ssrRays !== undefined) uAo.uSsrRays.value = ssrRays;
    if (dofSamples !== undefined) uDof.uDofSamples.value = dofSamples;
    if (bloomStrength !== undefined) uDof.uBloomStrength.value = bloomStrength;
    if (focusDist !== undefined) uDof.uFocusDist.value = focusDist;
    if (aperture !== undefined) uDof.uAperture.value = aperture;
  }

  render(scene, camera, timeSec, present = true) {
    const uAo = this.aoSsrMaterial.uniforms;
    uAo.uCameraNear.value = camera.near;
    uAo.uCameraFar.value = camera.far;
    uAo.uProj.value.copy(camera.projectionMatrix);
    uAo.uInvProj.value.copy(camera.projectionMatrixInverse);
    uAo.uTime.value = timeSec;
    this.dofToneMaterial.uniforms.uTime.value = timeSec;

    // 1. Render linear HDR PBR scene + planar plexiglass Reflector at exact target W×H
    this.renderer.setRenderTarget(this.hdrTarget);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // 2. Render Horizon GTAO + Multi-Ray SSR into shadedTarget at exact target W×H
    this.renderer.setRenderTarget(this.shadedTarget);
    this.renderer.render(this.aoSsrScene, this.orthoCamera);

    // 3. Render 45mm Macro Bokeh DoF + Specular Bloom + ACES + sRGB into compositeTarget at exact target W×H
    this.renderer.setRenderTarget(this.compositeTarget);
    this.renderer.render(this.dofToneScene, this.orthoCamera);

    // 4. Present 16:9 fitted (or Native 1:1) compositeTarget onto screen backbuffer
    this.renderer.setRenderTarget(null);
    if (present) this.renderer.render(this.blitScene, this.orthoCamera);
  }

  /**
   * Captures a distortion-free, un-letterboxed snapshot directly from compositeTarget (exact 16:9 in locked modes!)
   */
  captureCompositeJpeg(maxWidth = 720) {
    const aspect = this.height / Math.max(1, this.width);
    const snapW = Math.max(64, Math.min(maxWidth, this.width));
    const snapH = Math.max(36, Math.round(snapW * aspect));

    const snapTarget = new WebGLRenderTarget(snapW, snapH, {
      format: RGBAFormat,
      type: UnsignedByteType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    const prevLock = this.blitMaterial.uniforms.uLockAspect.value;
    this.blitMaterial.uniforms.uLockAspect.value = 0.0;
    this.renderer.setRenderTarget(snapTarget);
    this.renderer.render(this.blitScene, this.orthoCamera);
    this.renderer.setRenderTarget(null);
    this.blitMaterial.uniforms.uLockAspect.value = prevLock;

    const pixels = new Uint8Array(snapW * snapH * 4);
    this.renderer.readRenderTargetPixels(snapTarget, 0, 0, snapW, snapH, pixels);
    snapTarget.dispose();

    const tmp = document.createElement('canvas');
    tmp.width = snapW;
    tmp.height = snapH;
    const ctx = tmp.getContext('2d');
    const imgData = ctx.createImageData(snapW, snapH);
    const dst = imgData.data;
    const rowBytes = snapW * 4;
    // Flip WebGL bottom-up origin to standard top-down 2D canvas origin
    for (let y = 0; y < snapH; y++) {
      const srcOff = (snapH - 1 - y) * rowBytes;
      const dstOff = y * rowBytes;
      dst.set(pixels.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    ctx.putImageData(imgData, 0, 0);
    return tmp.toDataURL('image/jpeg', 0.91);
  }

  dispose() {
    this.hdrTarget.dispose();
    this.shadedTarget.dispose();
    this.compositeTarget.dispose();
    this.depthTexture.dispose();
    this.aoSsrMaterial.dispose();
    this.dofToneMaterial.dispose();
    this.blitMaterial.dispose();
    this._quadGeo.dispose();
  }
}
