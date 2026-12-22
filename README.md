# PULSEBENCH 3D

**Photorealistic WebGL 2.0 Mobile SoC & GPU Stress Benchmark** — built for testing handhelds, phones, and desktop GPUs with real multi-million-triangle hardware geometry, PBR materials, screen-space raymarched reflections (SSR), horizon GTAO, and frame-pacing telemetry.

### [▶ Launch PULSEBENCH 3D Live](https://keiretrogaming.github.io/pulsebench-3d/)

---

## What It Tests

- **Extreme Combined (Default):** Full photorealistic 10-layer HDI mainboard assembly (bare monocrystalline silicon die, brushed nickel bezel, instanced BGA solder ball grids, 01005 MLCCs, 4-phase R22 VRM, skived copper fin stack, and glossy black plexiglass planar reflections) + HDR post-processing.
- **Geometry Stress:** Pushes vertex throughput, instanced hardware geometry, and shadow passes (`~780K` tris on Lite up to `~11M+` tris/frame on Extreme).
- **ALU / Raymarch:** Stresses fragment shader ALU & bandwidth with multi-ray Screen-Space Reflections (SSR), Vogel-spiral Horizon GTAO, and 45mm Macro Bokeh Depth-of-Field.
- **Thermal Soak (3m / 5m / 10m):** Sustained full-load loop with thermal stability curve (`FPS` over time) to expose throttling and compare stock vs **PULSE / AutoTDP** profiles.

## Built-In Tools

- **Live Telemetry & Frame-Time Oscilloscope:** Tracks Average FPS, **1% Low**, **0.1% Low**, RMSSD frame-time jitter, stutter %, and thermal stability.
- **A/B Comparison & JSON Import/Export:** Save runs locally, tag average wattage (`W`) for **FPS/Watt** efficiency comparisons, or import JSON runs from another handheld.
- **1600×900 PNG Scorecard Exporter:** One-click dark-studio single-run and side-by-side A/B scorecards ready for YouTube overlays and thumbnails.
- **Clean B-Roll Mode (`H`):** Hides the HUD with an optional minimal FPS pill and cinematic camera toggle for recording clean footage.

## Stress Presets

| Preset | Geometry & Pipeline | Target Hardware |
| :--- | :--- | :--- |
| **Lite** | ~780K tris, 1K shadows, 10-tap GTAO | Older mobile chips / software fallback |
| **Standard** | ~2.4M tris, 2K shadows, 18-step SSR, Bokeh DoF | Midrange handhelds (Snapdragon 865 / RP5) |
| **Heavy** *(Default)* | ~5.4M tris, dual shadows, 2-ray SSR, 30-tap GTAO | Flagship handhelds (Snapdragon 8 Gen 2 / 3 / Elite) |
| **Extreme** | ~11M+ tris, 4K shadows, 2K reflections, 3-ray SSR | Desktop GPUs & flagship SoC torture testing |

## AI & Benchmark Disclaimer

- **AI-Assisted Development:** This project's code, procedural 3D geometry/textures, GLSL shaders, and documentation were generated with the assistance of AI coding tools (Google Antigravity), directed, reviewed, and tested on physical hardware by Kei's Retro Gaming.
- **Hardware & Browser Variance:** Because PULSEBENCH 3D runs inside browser WebGL 2.0, results depend on browser engine, ANGLE/GPU driver translation, display refresh rate (VSync), and OS power governors. Scores are best used for **same-browser A/B comparisons** (such as Stock vs PULSE / AutoTDP profiles or thermal throttling behavior over time) rather than direct comparison against native Vulkan benchmarks.

---

Created by **[Kei's Retro Gaming](https://youtube.com/@keiretrogaming)**.
