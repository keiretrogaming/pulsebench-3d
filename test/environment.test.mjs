import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanGpuName, parseBrowser, readPowerState } from '../src/environment.js';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

test('identifies the browser and its major version', () => {
  const cases = [
    [CHROME, 'Chrome', 156],
    [`${CHROME} Edg/156.0.1.2`, 'Edge', 156],
    [CHROME.replace('Chrome/156.0.0.0', 'Chrome/156.0.0.0 Electron/44.1.0'), 'Chromium', 156],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0', 'Firefox', 146],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1', 'Safari', 19],
    ['Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36', 'Samsung Internet', 29],
    ['something else', 'Unknown', 0],
  ];
  for (const [ua, name, major] of cases) assert.deepEqual(parseBrowser({ userAgent: ua }), { name, major }, ua);
});

test('reads charger state, and says unknown when the browser hides it', async () => {
  assert.deepEqual(await readPowerState({ getBattery: async () => ({ charging: false, level: 0.524 }) }), { source: 'battery', pct: 52 });
  assert.deepEqual(await readPowerState({ getBattery: async () => ({ charging: true, level: 1 }) }), { source: 'external', pct: 100 });
  assert.deepEqual(await readPowerState({}), { source: 'unknown', pct: null });
  assert.deepEqual(await readPowerState({ getBattery: async () => { throw new Error('denied'); } }), { source: 'unknown', pct: null });
});

test('GPU names come out clean from every browser format', () => {
  const cases = [
    ['ANGLE (AMD, AMD Radeon(TM) 890M Graphics (0x0000150E) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'AMD Radeon 890M Graphics'],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar', 'NVIDIA GeForce GTX 980 or similar'],
    ['ANGLE (Qualcomm, Adreno (TM) 830, OpenGL ES 3.2)', 'Adreno 830'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)', 'Apple M4'],
    ['Mali-G720-Immortalis MC12', 'Mali-G720-Immortalis MC12'],
    ['Radeon R9 200 Series, or similar', 'Radeon R9 200 Series or similar'],
  ];
  for (const [raw, name] of cases) assert.deepEqual(cleanGpuName(raw), { name, isMasked: false }, raw);
  assert.equal(cleanGpuName('').isMasked, true);
  assert.equal(cleanGpuName('Brave').isMasked, true);
  assert.equal(cleanGpuName('WebKit WebGL').isMasked, true);
});

test('trademark marks are left out of chip names', () => {
  assert.equal(cleanGpuName('ANGLE (AMD, AMD Radeon(TM) 890M Graphics (0x0000150E) Direct3D11 vs_5_0 ps_5_0, D3D11)').name, 'AMD Radeon 890M Graphics');
  assert.equal(cleanGpuName('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)').name, 'Intel Iris Xe Graphics');
});
