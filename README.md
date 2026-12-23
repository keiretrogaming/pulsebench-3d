<p align="center">
  <a href="https://keiretrogaming.github.io/pulsebench-3d/"><img src="docs/images/banner.webp" alt="PulseBench: a GPU, CPU and SoC benchmark that runs in your browser" width="100%"></a>
</p>

<p align="center">
  <b>Put your handheld, phone or PC under a real load, then find out whether your tuning actually helped.</b><br>
  One HTML file. Nothing to install. Nothing is uploaded.
</p>

<p align="center">
  <a href="https://keiretrogaming.github.io/pulsebench-3d/"><img src="docs/images/launch.webp" alt="Launch PulseBench" width="340"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-2.0-e29b61?style=flat-square&labelColor=0c0f15" alt="Version 2.0">
  <img src="https://img.shields.io/badge/graphics-WebGL_2-e29b61?style=flat-square&labelColor=0c0f15" alt="Graphics: WebGL 2">
  <img src="https://img.shields.io/badge/CPU-WebAssembly_+_SIMD-4cc9e8?style=flat-square&labelColor=0c0f15" alt="CPU: WebAssembly and SIMD">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-34d399?style=flat-square&labelColor=0c0f15" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="#the-three-tests">Tests</a> ·
  <a href="#your-first-run">First run</a> ·
  <a href="#compare-two-runs">Compare</a> ·
  <a href="#gpu-presets">Presets</a> ·
  <a href="#made-for-recording">Recording</a> ·
  <a href="#good-to-know">Good to know</a>
</p>

<p align="center">
  <img src="docs/images/camera-path.webp" alt="Animated tour of the handheld mainboard: the whole board, a low side view, the silicon die, the copper fins and a top view" width="100%">
  <br><sub>Part of the camera path that every device renders. Every picture on this page comes straight from PulseBench.</sub>
</p>

## The three tests

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/images/test-gpu.webp" alt="GPU test running over a close-up of the copper cooling fins"><br><b>GPU</b><br>Draws a detailed 3D mainboard</td>
    <td width="33%" valign="top"><img src="docs/images/test-cpu.webp" alt="CPU test running with a load bar for each thread"><br><b>CPU</b><br>Runs math on one thread, then on all</td>
    <td width="33%" valign="top"><img src="docs/images/test-soc.webp" alt="SoC test running over a top view of the mainboard"><br><b>SoC</b><br>Runs both at once, sharing power</td>
  </tr>
</table>

### GPU

The scene is a handheld mainboard with shadows, reflections, ambient occlusion and depth of field.

| Workload | What it stresses |
| :--- | :--- |
| **Extreme Combined** *(default)* | Everything at once |
| **Geometry Stress** | Triangles and shadow maps |
| **ALU / Raymarch** | Pixel shading and memory bandwidth |
| **Thermal Soak** | 3, 5 or 10 minutes of the combined load, to show throttling |

You can run them in two ways:

- **Uncapped** *(default)*: every device draws the same frames as fast as its GPU can finish them. Refresh rate and screen size barely affect the result, so this is the one for comparing GPUs.
- **On-screen**: shows every frame and measures 1% lows, jitter and stutter. FPS cannot go above your display's refresh rate, and PulseBench tells you when that limit was reached.

### CPU

3D drawing stops during the test, so it takes no power from the CPU. Every device runs the same WebAssembly program, on up to 64 threads.

| Result | What it measures |
| :--- | :--- |
| **INT64** (GOPS) | 64-bit integer math |
| **FP64** (GFLOPS) | 64-bit floating-point math |
| **SIMD FP32** (GFLOPS) | 128-bit vector math |
| **4 MB latency** (ns) | Time for one random step through 4 MB of memory |

### SoC

CPU threads and the 3D scene run at the same time, to show how a chip shares its power between them.

## Your first run

1. [Open PulseBench](https://keiretrogaming.github.io/pulsebench-3d/), close other apps and plug in the charger.
2. Pick **GPU**, **CPU** or **SoC** at the top and press **Run**. The default is 3 passes of 30 seconds with cooldowns, about 2 minutes.
3. Save the result, or export it as a scorecard.

<p align="center">
  <img src="docs/images/scorecard.webp" alt="GPU scorecard for a Radeon 890M: 10,010 points, 61.8 FPS on average, 0.8% spread between passes" width="100%">
  <br><sub>A real default run on a laptop with a Radeon 890M.</sub>
</p>

**What the scores mean**

| Score | Reference |
| :--- | :--- |
| **GPU** | 10,000 points = a Radeon 890M at the same preset and resolution. Twice the FPS gives twice the score. |
| **CPU** | 1,000 points = one fast core of a Ryzen AI 9 HX 370. |
| **SoC** | The geometric mean of both, so a 10% gain on either side counts the same. |

> [!IMPORTANT]
> Compare GPU scores only within the same preset and resolution. Scores from version 2 cannot be compared with version 1.

**Run it offline:** open [`index.html`](index.html) on GitHub, choose **Download raw file**, and open the file in your browser. The live page also has a download link at the bottom of its settings menu.

## Compare two runs

Save a run, change something, run again, then open **Compare A/B**. It works for stock against PULSE / AutoTDP profiles, one device against another, or before and after a repaste.

<p align="center">
  <img src="docs/images/compare.webp" alt="Comparison of a Radeon 890M and an RTX 5060 Laptop GPU: 10,010 against 18,367 points, 83.5% higher" width="100%">
  <br><sub>Two real runs on the same laptop: built-in Radeon 890M against RTX 5060. The tag at the top right points out that the GPUs differ.</sub>
</p>

- **Tells you when a gap is only noise.** A difference counts as better or worse only when it is at least 3% and larger than the variation between passes would explain. "Within noise" means the test cannot tell the two runs apart, not that they are equal.
- **Checks that the comparison is fair.** You get a warning when settings, GPU, browser, power source or version do not match.
- **FPS per watt.** Type in the average watts from your own meter or tuning app.
- **Moves between devices.** Export a run as JSON on one device and import it on another.

> [!TIP]
> Heat can shift a whole run. Let the device cool between runs, and repeat any result that matters.

## GPU presets

Triangles are in millions per frame, counted over every pass of the combined workload.

| Preset | Triangles | Meant for | Effects |
| :--- | ---: | :--- | :--- |
| **Lite** | 0.7&nbsp;M | Older phones, software rendering | 1K shadows, 10-sample AO |
| **Standard** | 3.1&nbsp;M | Midrange handhelds (Snapdragon 865 class) | 2K shadows, 18-step SSR |
| **Heavy** *(default)* | 17.4&nbsp;M | Flagship handhelds (Snapdragon 8 Gen 2 and newer), laptops | 2K + 1K shadows, 2-ray SSR, 30-sample AO |
| **Extreme** | 44.9&nbsp;M | Desktop GPUs | 4K + 2K shadows, 2K reflections, 3-ray SSR |

<sub>AO = ambient occlusion. SSR = screen-space reflections.</sub>

720p, 1080p, 1440p and 4K always render that exact size, whatever your screen is. **Native** follows your window, so only compare it with the same window on the same device.

## Made for recording

<table>
  <tr>
    <td width="50%"><img src="docs/images/shot-die.webp" alt="Close-up of the silicon die with a rainbow sheen"></td>
    <td width="50%"><img src="docs/images/shot-side.webp" alt="Low side view across the mainboard"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/shot-cutaway.webp" alt="Cutaway copper cold plate showing the CPU cores below"></td>
    <td width="50%"><img src="docs/images/shot-springs.webp" alt="CPU test rig from the side, with springs and probe wires"></td>
  </tr>
</table>

- **Clean footage:** press <kbd>H</kbd> to hide the interface. You can keep a small FPS counter and switch on the cinematic camera.
- **Scorecards:** export a 1600×900 PNG of one run or of a side-by-side comparison, ready for videos and thumbnails.
- **Five camera angles** for each model, plus a free camera.

| Key | Action | Key | Action |
| :---: | :--- | :---: | :--- |
| <kbd>1</kbd>–<kbd>5</kbd> | Camera angles | <kbd>F</kbd> | Full screen |
| <kbd>0</kbd> or <kbd>R</kbd> | Free camera, reset view | <kbd>?</kbd> | Quick guide |
| <kbd>H</kbd> | Hide or show the interface | <kbd>Esc</kbd> | Close a window |

## Good to know

- **Use the same browser for both runs.** Browsers translate graphics calls and compile WebAssembly differently.
- **Do not compare these scores with native benchmarks**, such as Vulkan ones.
- **Do not mix uncapped and on-screen scores.** The two tests load a GPU differently.
- **Watts and temperature** cannot be read from a browser. PulseBench never shows a guess for them.
- **Your results stay in your browser.** Your last 10 unsaved ones are listed under Compare until you close or reload the page.

**Tested on** Windows 11 with Chrome 159 and Firefox 162. Version 2 has not been tested in Safari or on phones yet.

<details>
<summary><b>More about how it measures</b></summary>

<br>

- **Passes:** you get the middle value of each number, and the spread between passes. Single-pass runs use a wider noise margin.
- **Stability** compares speed over whole 15-second camera loops, so a heavy camera angle does not look like throttling.
- **Uncapped test:** only every 15th frame is shown on screen. On one laptop RTX 5060 it ran 8–15% slower than the same frames all shown on screen.
- **Memory latency** comes from the fastest quarter of the test, so other apps disturb it less.
- **Fast and slow cores:** many chips have both, and the system decides where a test runs. This mostly affects single-core results and the scaling figure. On the reference laptop a fast core is about 1.6 times as quick as a compact one.
- **The GPU tests also use the CPU**, about one core on the reference laptop. On phones and handhelds both share the same power.
- **GPU time** needs a browser feature that Chrome and Edge have and Firefox does not. FPS and score work without it.
- **Firefox hides the exact GPU model** and reports a similar one. You can type the real name in the results window.
- **Reference scores** were measured plugged in, with Chrome 159.

</details>

<details>
<summary><b>For developers</b></summary>

<br>

```sh
npm ci          # exact versions from the lockfile
npm test        # unit tests, including real worker threads
npm run build   # writes index.html and dist/pulsebench_3d.html
```

Source is in `src/`. `index.html` is generated, so change `src/` and build again. When a change affects scores, raise the version in both `src/version.js` and `package.json`. Reference speeds are in `src/scoring.js`.

</details>

## Credits

The code, 3D geometry, shaders, WebAssembly kernels and documentation were made with the help of AI coding tools (Google Antigravity and Claude Code), directed by Kei's Retro Gaming.

PulseBench is released under the [MIT license](LICENSE). It includes [three.js](https://threejs.org), also under the MIT license.

<p align="center">
  Created by <b><a href="https://youtube.com/@keiretrogaming">Kei's Retro Gaming</a></b>
</p>
